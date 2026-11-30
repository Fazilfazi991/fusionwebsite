-- Sandbox submissions may provide a sample screenshot without a reference.
-- A missing reference must be corrected before verification can create records.
alter table public.payment_submissions alter column synthetic_reference drop not null;
alter table public.payment_submissions add constraint payment_submission_has_evidence
  check (synthetic_reference is not null or screenshot_path is not null) not valid;

create or replace function public.submit_onboarding_payment(
  p_invitation_id uuid, p_amount_minor bigint, p_reference text,
  p_idempotency_key uuid, p_screenshot_path text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  invitation public.investor_invitations;
  profile public.investor_profiles;
  existing public.payment_submissions;
  result public.payment_submissions;
  normalized text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  normalized := nullif(upper(trim(p_reference)), '');
  if normalized is not null and normalized !~ '^[A-Z0-9][A-Z0-9/-]{5,63}$' then raise exception 'Invalid transaction reference'; end if;
  if normalized is null and p_screenshot_path is null then raise exception 'A test reference or sample image is required'; end if;
  if p_amount_minor < 100000 or p_amount_minor > 100000000000 then raise exception 'Invalid amount'; end if;
  if p_screenshot_path is not null and ((storage.foldername(p_screenshot_path))[1] is distinct from auth.uid()::text or (storage.foldername(p_screenshot_path))[2] is distinct from 'submissions') then raise exception 'Invalid upload path'; end if;
  if p_screenshot_path is not null and not exists (select 1 from storage.objects where bucket_id='investor-private' and name=p_screenshot_path) then raise exception 'Sample image was not uploaded'; end if;
  select * into existing from public.payment_submissions where user_id=auth.uid() and idempotency_key=p_idempotency_key;
  if found then return existing.id; end if;
  select * into profile from public.investor_profiles where user_id=auth.uid() for update;
  if not found or profile.account_status <> 'suspended' or profile.onboarding_status not in ('details_submitted','correction_required') then raise exception 'Onboarding submission is not available'; end if;
  select * into invitation from public.investor_invitations where id=p_invitation_id and auth_user_id=auth.uid() for update;
  if not found or invitation.status not in ('invited','consumed') or (invitation.status='invited' and invitation.expires_at <= now()) then raise exception 'Invitation is invalid or expired'; end if;
  if invitation.expected_amount_minor is not null and invitation.expected_amount_minor <> p_amount_minor then raise exception 'The invited amount cannot be changed'; end if;
  if exists(select 1 from public.payment_submissions where invitation_id=p_invitation_id and status in ('submitted','under_review')) then raise exception 'A submission is already pending review'; end if;
  insert into public.payment_submissions(user_id,amount_minor,submitted_amount_minor,expected_amount_minor,synthetic_reference,idempotency_key,screenshot_path,status,environment,invitation_id)
    values(auth.uid(),p_amount_minor,p_amount_minor,invitation.expected_amount_minor,normalized,p_idempotency_key,p_screenshot_path,'submitted','sandbox',p_invitation_id) returning * into result;
  update public.investor_profiles set onboarding_status='payment_verification_pending',updated_at=now() where user_id=auth.uid();
  update public.investor_invitations set status='consumed',updated_at=now() where id=p_invitation_id and status='invited';
  update public.payment_submissions set status='superseded' where invitation_id=p_invitation_id and id<>result.id and status='requires_clarification';
  return result.id;
end;
$$;
revoke all on function public.submit_onboarding_payment(uuid,bigint,text,uuid,text) from public,anon;
grant execute on function public.submit_onboarding_payment(uuid,bigint,text,uuid,text) to authenticated;

create function public.require_reference_before_verification() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'verified' and new.synthetic_reference is null then
    raise exception 'A transaction reference is required before verification';
  end if;
  return new;
end;
$$;
create trigger payment_reference_before_verification before update of status on public.payment_submissions
  for each row execute function public.require_reference_before_verification();
