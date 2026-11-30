-- New applicants use an internal application record to preserve historical
-- review/approval relationships; they never receive or present an invite token.
alter table public.investor_invitations add column self_registered boolean not null default false;
grant select(self_registered) on public.investor_invitations to service_role;
grant select(id,version) on public.sandbox_global_terms to service_role;

create table public.investor_registration_limits (
  bucket text primary key,
  window_started_at timestamptz not null default now(),
  attempts integer not null default 1 check (attempts > 0)
);
alter table public.investor_registration_limits enable row level security;
revoke all on public.investor_registration_limits from public, anon, authenticated;

create function public.consume_investor_registration_limit(p_buckets text[])
returns boolean language plpgsql security definer set search_path = '' as $$
declare bucket_key text; count_now integer; limit_now integer; allowed boolean := true;
begin
  if p_buckets is null or cardinality(p_buckets) <> 3 then raise exception 'Invalid limit buckets'; end if;
  foreach bucket_key in array p_buckets loop
    if bucket_key !~ '^(global|ip|email):[a-f0-9]{64}$' then raise exception 'Invalid limit bucket'; end if;
    limit_now := case when bucket_key like 'global:%' then 60 when bucket_key like 'ip:%' then 10 else 3 end;
    insert into public.investor_registration_limits as limits(bucket, window_started_at, attempts)
    values(bucket_key, now(), 1)
    on conflict(bucket) do update set
      window_started_at = case when limits.window_started_at < now() - interval '15 minutes' then now() else limits.window_started_at end,
      attempts = case when limits.window_started_at < now() - interval '15 minutes' then 1 else limits.attempts + 1 end
    returning attempts into count_now;
    if count_now > limit_now then allowed := false; end if;
  end loop;
  return allowed;
end; $$;
revoke all on function public.consume_investor_registration_limit(text[]) from public, anon, authenticated;
grant execute on function public.consume_investor_registration_limit(text[]) to service_role;

create function public.initialize_common_investor_application(
  p_user_id uuid, p_email text, p_name text, p_mobile text, p_address text,
  p_identity_type text, p_masked_identity text, p_reference text, p_token_hash text
) returns void language plpgsql security definer set search_path = '' as $$
declare stored_email text; confirmed_at timestamptz;
begin
  select lower(email), email_confirmed_at into stored_email, confirmed_at from auth.users where id=p_user_id;
  if stored_email is null or stored_email <> lower(p_email) or confirmed_at is not null then raise exception 'Invalid unverified applicant'; end if;
  if not exists(select 1 from public.sandbox_global_terms) then raise exception 'Sandbox terms unavailable'; end if;
  insert into public.investor_invitations(auth_user_id,recipient_email,recipient_name,invitation_token_hash,expires_at,status,created_by,self_registered)
    values(p_user_id,lower(p_email),p_name,p_token_hash,'infinity'::timestamptz,'consumed',p_user_id,true);
  insert into public.investor_profiles(user_id,investor_reference,full_name,mobile,address,identity_type,masked_identity,account_status,onboarding_status)
    values(p_user_id,p_reference,p_name,p_mobile,p_address,p_identity_type,p_masked_identity,'suspended','invited');
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
    values(p_user_id,'applicant','create_common_application','investor_profiles',p_user_id,jsonb_build_object('account_status','suspended','onboarding_status','invited'));
end; $$;
revoke all on function public.initialize_common_investor_application(uuid,text,text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.initialize_common_investor_application(uuid,text,text,text,text,text,text,text,text) to service_role;
