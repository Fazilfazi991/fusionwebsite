-- Auto-confirmation is limited to the server-created sandbox application.
-- It does not establish that the applicant owns the supplied email address.
create function public.initialize_common_auto_sandbox_application(
  p_user_id uuid, p_email text, p_name text, p_mobile text, p_address text,
  p_identity_type text, p_masked_identity text, p_reference text, p_token_hash text
) returns void language plpgsql security definer set search_path = '' as $$
declare stored_email text; confirmed_at timestamptz; investor_role text;
begin
  select lower(email), email_confirmed_at, raw_app_meta_data->>'investment_role'
    into stored_email, confirmed_at, investor_role from auth.users where id=p_user_id;
  if stored_email is null or stored_email <> lower(p_email) or confirmed_at is null or investor_role is distinct from 'investor'
     or exists(select 1 from public.investor_profiles where user_id=p_user_id)
     or exists(select 1 from public.investor_invitations where auth_user_id=p_user_id) then
    raise exception 'Invalid new sandbox applicant';
  end if;
  if not exists(select 1 from public.sandbox_global_terms) then raise exception 'Sandbox terms unavailable'; end if;
  insert into public.investor_invitations(auth_user_id,recipient_email,recipient_name,invitation_token_hash,expires_at,status,created_by,self_registered)
    values(p_user_id,lower(p_email),p_name,p_token_hash,'infinity'::timestamptz,'consumed',p_user_id,true);
  insert into public.investor_profiles(user_id,investor_reference,full_name,mobile,address,identity_type,masked_identity,account_status,onboarding_status)
    values(p_user_id,p_reference,p_name,p_mobile,p_address,p_identity_type,p_masked_identity,'suspended','details_submitted');
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
    values(p_user_id,'applicant','create_auto_confirmed_sandbox_application','investor_profiles',p_user_id,
      jsonb_build_object('account_status','suspended','onboarding_status','details_submitted','email_ownership_verified',false));
end; $$;
revoke all on function public.initialize_common_auto_sandbox_application(uuid,text,text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.initialize_common_auto_sandbox_application(uuid,text,text,text,text,text,text,text,text) to service_role;
