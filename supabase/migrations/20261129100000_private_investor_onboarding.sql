create table public.investor_invitations (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users(id) on delete restrict,
  recipient_email text not null,
  recipient_name text,
  expected_amount_minor bigint check (expected_amount_minor is null or expected_amount_minor between 100000 and 100000000000),
  invitation_token_hash text not null unique,
  expires_at timestamptz not null,
  status text not null default 'invited' check (status in ('invited','consumed','revoked','expired')),
  internal_notes text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.investor_profiles
  add column onboarding_status text not null default 'active'
    check (onboarding_status in ('invited','details_submitted','payment_verification_pending','approved','active','verification_rejected','correction_required','invitation_expired','invitation_revoked')),
  add column identity_type text check (identity_type in ('PAN','Aadhaar')),
  add column masked_identity text,
  add column approved_at timestamptz;
alter table public.investor_profiles alter column account_status set default 'suspended';
alter table public.investor_profiles alter column onboarding_status set default 'invited';

alter table public.payment_submissions
  add column invitation_id uuid references public.investor_invitations(id) on delete restrict,
  add column expected_amount_minor bigint check (expected_amount_minor is null or expected_amount_minor between 100000 and 100000000000),
  add column submitted_amount_minor bigint;

alter table public.payment_submissions drop constraint if exists payment_submissions_status_check;
alter table public.payment_submissions add constraint payment_submissions_status_check
  check (status in ('submitted','under_review','verified','rejected','requires_clarification','superseded'));

update public.payment_submissions set submitted_amount_minor = amount_minor where submitted_amount_minor is null;
create function public.set_submitted_amount_minor() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.submitted_amount_minor is null then new.submitted_amount_minor := new.amount_minor; end if;
  return new;
end;
$$;
create trigger payment_submission_submitted_amount before insert on public.payment_submissions
  for each row execute function public.set_submitted_amount_minor();
alter table public.payment_submissions alter column submitted_amount_minor set not null;
alter table public.payment_submissions add constraint payment_submissions_submitted_amount_match
  check (submitted_amount_minor = amount_minor);
create unique index payment_submissions_reference_upper_idx on public.payment_submissions (upper(synthetic_reference));
create index investor_invitations_status_expiry_idx on public.investor_invitations(status, expires_at);
revoke select on public.payment_submissions from authenticated;
grant select (id,user_id,amount_minor,synthetic_reference,idempotency_key,screenshot_path,status,reviewed_by,reviewed_at,investment_id,receipt_id,environment,created_at,invitation_id,expected_amount_minor,submitted_amount_minor) on public.payment_submissions to authenticated;

alter table public.investor_invitations enable row level security;
create policy investor_invitations_admin_all on public.investor_invitations for all to authenticated
  using ((select public.is_investment_admin())) with check ((select public.is_investment_admin()));
revoke all on public.investor_invitations from anon, authenticated;
grant select on public.investor_invitations to authenticated;

create function public.revoke_investor_invitation(p_invitation_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare invitation public.investor_invitations;
begin
  if not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
  select * into invitation from public.investor_invitations where id=p_invitation_id for update;
  if not found or invitation.status not in ('invited','consumed') then raise exception 'Invitation cannot be revoked'; end if;
  if exists(select 1 from public.investor_profiles where user_id=invitation.auth_user_id and onboarding_status='active') then raise exception 'Active investor access must be suspended instead'; end if;
  update public.investor_invitations set status='revoked',updated_at=now() where id=p_invitation_id;
  update public.investor_profiles set onboarding_status='invitation_revoked',account_status='suspended',updated_at=now() where user_id=invitation.auth_user_id;
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
    values(auth.uid(),'admin','revoke_investor_invitation','investor_invitations',p_invitation_id,jsonb_build_object('status','revoked'));
end;
$$;
revoke all on function public.revoke_investor_invitation(uuid) from public,anon;
grant execute on function public.revoke_investor_invitation(uuid) to authenticated;

drop policy if exists investor_storage_upload_screenshots on storage.objects;
create policy investor_storage_upload_screenshots on storage.objects for insert to authenticated
  with check (bucket_id='investor-private' and (storage.foldername(name))[1]=(select auth.uid())::text and (storage.foldername(name))[2]='submissions'
    and exists(select 1 from public.investor_profiles p where p.user_id=(select auth.uid()) and p.account_status='active'));

drop policy if exists payment_submissions_insert_self on public.payment_submissions;
create policy payment_submissions_insert_self on public.payment_submissions for insert to authenticated
  with check ((select auth.uid()) = user_id and status = 'submitted' and reviewed_by is null and reviewed_at is null and investment_id is null and receipt_id is null and admin_notes is null
    and invitation_id is null and expected_amount_minor is null
    and (screenshot_path is null or ((storage.foldername(screenshot_path))[1]=(select auth.uid())::text and (storage.foldername(screenshot_path))[2]='submissions'))
    and exists(select 1 from public.investor_profiles p where p.user_id=(select auth.uid()) and p.account_status='active' and p.onboarding_status='active'));

drop policy if exists investor_documents_read_self on public.investor_documents;
create policy investor_documents_read_self on public.investor_documents for select to authenticated
  using ((select public.is_investment_admin()) or ((select auth.uid()) = user_id and exists(select 1 from public.investor_profiles p where p.user_id=(select auth.uid()) and p.account_status='active' and p.onboarding_status='active')));

drop policy if exists investor_storage_read_self on storage.objects;
create policy investor_storage_read_self on storage.objects for select to authenticated
  using (bucket_id='investor-private' and (storage.foldername(name))[1]=(select auth.uid())::text
    and exists(select 1 from public.investor_profiles p where p.user_id=(select auth.uid()) and p.account_status='active' and p.onboarding_status='active'));

create or replace function public.verify_sandbox_payment(p_submission_id uuid,p_admin_notes text default null)
returns table(investment_id uuid,investment_reference text,receipt_id uuid,receipt_reference text)
language plpgsql security definer set search_path = '' as $$
declare
  submission public.payment_submissions;
  investment public.investment_records;
  receipt public.payment_receipts;
  locked_account uuid;
  clearing_account uuid;
  ledger_transaction uuid;
  terms public.investment_terms;
  before_state jsonb;
  agreement_document_id uuid;
  receipt_document_id uuid;
begin
  if not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
  select * into submission from public.payment_submissions where id=p_submission_id for update;
  if not found then raise exception 'Submission not found'; end if;
  if submission.status='verified' then
    return query select ir.id,ir.investment_reference,pr.id,pr.receipt_reference from public.investment_records ir join public.payment_receipts pr on pr.investment_id=ir.id where ir.source_payment_submission_id=p_submission_id;
    return;
  end if;
  if submission.status not in ('submitted','under_review') then raise exception 'Submission cannot be verified from this status'; end if;
  if submission.invitation_id is not null and not exists (
    select 1 from public.investor_profiles p join public.investor_invitations i on i.auth_user_id=p.user_id
    where p.user_id=submission.user_id and p.onboarding_status='payment_verification_pending'
      and i.id=submission.invitation_id and i.status='consumed'
  ) then raise exception 'Onboarding is not awaiting approval'; end if;
  before_state:=to_jsonb(submission);
  select * into terms from public.investment_terms where version='sandbox-v1';
  if terms.id is null then raise exception 'Sandbox terms are unavailable'; end if;
  insert into public.investment_records(user_id,principal_minor,terms_id,started_at,matures_at,source_payment_submission_id,created_by)
    values(submission.user_id,submission.amount_minor,terms.id,now(),now()+make_interval(days=>terms.cycle_days),submission.id,auth.uid()) returning * into investment;
  insert into public.payment_receipts(user_id,payment_submission_id,investment_id,amount_minor,payment_reference,payment_date,verified_at)
    values(submission.user_id,submission.id,investment.id,submission.amount_minor,submission.synthetic_reference,submission.created_at,now()) returning * into receipt;
  insert into public.investor_documents(document_reference,user_id,investment_id,document_type,storage_path,mime_type,file_size_bytes,status,created_by)
    values('FVG-AGR-'||right(investment.investment_reference,4),submission.user_id,investment.id,'agreement',submission.user_id::text||'/documents/'||investment.investment_reference||'-agreement-v1.pdf','application/pdf',1,'sample',auth.uid()) returning id into agreement_document_id;
  insert into public.investor_documents(document_reference,user_id,investment_id,payment_submission_id,document_type,storage_path,mime_type,file_size_bytes,status,created_by)
    values(receipt.receipt_reference,submission.user_id,investment.id,submission.id,'payment_receipt',submission.user_id::text||'/documents/'||receipt.receipt_reference||'.pdf','application/pdf',1,'verified',auth.uid()) returning id into receipt_document_id;
  update public.payment_receipts set document_id=receipt_document_id where id=receipt.id returning * into receipt;
  update public.payment_submissions set status='verified',admin_notes=p_admin_notes,reviewed_by=auth.uid(),reviewed_at=now(),investment_id=investment.id,receipt_id=receipt.id where id=submission.id;
  insert into public.investor_accounts(user_id,environment) values(submission.user_id,'sandbox') on conflict(user_id) do nothing;
  insert into public.ledger_accounts(user_id,account_type) values(submission.user_id,'locked_principal') on conflict do nothing;
  select id into locked_account from public.ledger_accounts where user_id=submission.user_id and account_type='locked_principal';
  insert into public.ledger_accounts(account_type) values('sandbox_clearing') on conflict do nothing;
  select id into clearing_account from public.ledger_accounts where user_id is null and account_type='sandbox_clearing';
  insert into public.ledger_transactions(transaction_type,idempotency_key,actor_id) values('sandbox_payment_verified','verified-payment:'||submission.id::text,auth.uid()) returning id into ledger_transaction;
  insert into public.ledger_entries(transaction_id,account_id,amount_minor) values(ledger_transaction,locked_account,submission.amount_minor),(ledger_transaction,clearing_account,-submission.amount_minor);
  if submission.invitation_id is not null then
    update public.investor_profiles set onboarding_status='approved',account_status='active',approved_at=now(),updated_at=now() where user_id=submission.user_id;
    update public.investor_profiles set onboarding_status='active',updated_at=now() where user_id=submission.user_id;
    update public.investor_invitations set status='consumed',updated_at=now() where id=submission.invitation_id;
  end if;
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state)
    values(auth.uid(),'admin','verify_sandbox_payment','payment_submissions',submission.id,before_state,jsonb_build_object('status','verified','investment_reference',investment.investment_reference,'receipt_reference',receipt.receipt_reference));
  if submission.invitation_id is not null then
    insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state)
      values(auth.uid(),'admin','onboarding_approved','investor_profiles',submission.user_id,jsonb_build_object('onboarding_status','payment_verification_pending'),jsonb_build_object('onboarding_status','active','account_status','active'));
  end if;
  return query select investment.id,investment.investment_reference,receipt.id,receipt.receipt_reference;
end;
$$;

create or replace function public.review_onboarding_payment(p_submission_id uuid,p_decision text,p_admin_notes text default null)
returns public.payment_submissions language plpgsql security definer set search_path = '' as $$
declare submission public.payment_submissions; profile public.investor_profiles;
begin
  if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
  if p_decision not in ('approve','reject','correction') then raise exception 'Invalid onboarding decision'; end if;
  select * into submission from public.payment_submissions where id=p_submission_id for update;
  if not found or submission.invitation_id is null then raise exception 'Onboarding submission not found'; end if;
  if submission.status not in ('submitted','under_review','requires_clarification') then raise exception 'Submission has already been decided'; end if;
  select * into profile from public.investor_profiles where user_id=submission.user_id for update;
  if not found then raise exception 'Onboarding profile not found'; end if;
  if p_decision='approve' then
    perform * from public.verify_sandbox_payment(p_submission_id,p_admin_notes);
    select * into submission from public.payment_submissions where id=p_submission_id;
    return submission;
  end if;
  if p_decision='reject' then
    update public.payment_submissions set status='rejected',admin_notes=left(p_admin_notes,1000),reviewed_by=auth.uid(),reviewed_at=now() where id=p_submission_id returning * into submission;
    update public.investor_profiles set onboarding_status='verification_rejected',account_status='suspended',updated_at=now() where user_id=profile.user_id;
  else
    update public.payment_submissions set status='requires_clarification',admin_notes=left(p_admin_notes,1000),reviewed_by=auth.uid(),reviewed_at=now() where id=p_submission_id returning * into submission;
    update public.investor_profiles set onboarding_status='correction_required',account_status='suspended',updated_at=now() where user_id=profile.user_id;
  end if;
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state)
    values(auth.uid(),'admin','onboarding_'||p_decision,'payment_submissions',submission.id,jsonb_build_object('status','submitted'),jsonb_build_object('status',submission.status,'onboarding_status',case when p_decision='reject' then 'verification_rejected' else 'correction_required' end,'note',left(p_admin_notes,1000)));
  return submission;
end;
$$;

revoke all on function public.review_onboarding_payment(uuid,text,text) from public,anon;
grant execute on function public.review_onboarding_payment(uuid,text,text) to authenticated;

create or replace function public.submit_onboarding_payment(
  p_invitation_id uuid,
  p_amount_minor bigint,
  p_reference text,
  p_idempotency_key uuid,
  p_screenshot_path text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare invitation public.investor_invitations; profile public.investor_profiles; existing public.payment_submissions; result public.payment_submissions; normalized text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  normalized := upper(trim(p_reference));
  if normalized !~ '^[A-Z0-9][A-Z0-9/-]{5,63}$' then raise exception 'Invalid transaction reference'; end if;
  if p_amount_minor < 100000 or p_amount_minor > 100000000000 then raise exception 'Invalid amount'; end if;
  if p_screenshot_path is not null and (storage.foldername(p_screenshot_path))[1] <> auth.uid()::text then raise exception 'Invalid upload path'; end if;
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

create or replace function public.set_investor_account_status(p_user_id uuid,p_status text)
returns public.investor_profiles language plpgsql security definer set search_path = '' as $$
declare profile public.investor_profiles; before_state jsonb;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 if p_status not in ('active','suspended') then raise exception 'Invalid account status'; end if;
 select * into profile from public.investor_profiles where user_id=p_user_id for update;
 if not found then raise exception 'Investor account not found'; end if;
 if p_status='active' and profile.onboarding_status <> 'active' then raise exception 'Onboarding approval is required before activation'; end if;
 before_state:=to_jsonb(profile);
 update public.investor_profiles set account_status=p_status,updated_at=now() where user_id=p_user_id returning * into profile;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state)
 values(auth.uid(),'admin','set_investor_account_status','investor_profiles',p_user_id,before_state,to_jsonb(profile));
 return profile;
end; $$;

revoke all on function public.verify_sandbox_payment(uuid,text) from public,anon;
grant execute on function public.verify_sandbox_payment(uuid,text) to authenticated;
