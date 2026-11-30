-- Review is a sandbox acknowledgement bound to immutable project terms, not a signature.
alter table public.investor_invitations add column project_terms_id uuid references public.sandbox_project_terms(id) on delete restrict;
grant select(project_terms_id) on public.investor_invitations to service_role;

create table public.sandbox_term_reviews (
 id uuid primary key default gen_random_uuid(),
 review_sequence bigint generated always as identity unique,
 invitation_id uuid not null references public.investor_invitations(id) on delete restrict,
 user_id uuid not null references public.investor_profiles(user_id) on delete restrict,
 project_terms_id uuid not null references public.sandbox_project_terms(id) on delete restrict,
 reviewed_amount_minor bigint not null check(reviewed_amount_minor between 100000 and 100000000000),
 agreement_template_version text not null default 'agreement-v1' check(agreement_template_version='agreement-v1'),
 agreement_template_sha256 text not null default '3c8fbfcb89596c224a9e5e05d9db4e8f5563df586dead6a934920e7d785ce12e' check(agreement_template_sha256='3c8fbfcb89596c224a9e5e05d9db4e8f5563df586dead6a934920e7d785ce12e'),
 reviewed_at timestamptz not null default clock_timestamp()
);
alter table public.sandbox_term_reviews enable row level security;
revoke all on public.sandbox_term_reviews from public,anon,authenticated;
grant select on public.sandbox_term_reviews to authenticated;
create policy sandbox_terms_review_read on public.sandbox_term_reviews for select to authenticated
 using ((select public.is_investment_admin()) or user_id=(select auth.uid()));

-- Existing versions remain unchanged and new versions are append-only, even for
-- privileged direct SQL. This preserves the exact terms referenced by a review.
create function public.prevent_sandbox_terms_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin raise exception 'Sandbox project and partner versions are immutable'; end; $$;
create trigger sandbox_project_immutable before update or delete on public.sandbox_project_terms for each row execute function public.prevent_sandbox_terms_mutation();
create trigger sandbox_partner_immutable before update or delete on public.sandbox_project_partners for each row execute function public.prevent_sandbox_terms_mutation();
create trigger sandbox_review_immutable before update or delete on public.sandbox_term_reviews for each row execute function public.prevent_sandbox_terms_mutation();

-- Every agreement job must use exactly the immutable template acknowledged for
-- this investment. Receipt jobs have their own pinned template in the queue.
create function public.require_reviewed_agreement_template() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if new.template_version='agreement-v1' and not exists (
   select 1 from public.investment_records i
   join public.payment_submissions s on s.id=i.source_payment_submission_id
   join public.sandbox_term_reviews r on r.invitation_id=s.invitation_id and r.user_id=s.user_id
    and r.project_terms_id=s.project_terms_id and r.reviewed_amount_minor=s.amount_minor
   where i.id=new.investment_id and r.agreement_template_version=new.template_version and r.agreement_template_sha256=new.template_sha256
    and r.review_sequence=(select max(latest.review_sequence) from public.sandbox_term_reviews latest where latest.invitation_id=s.invitation_id and latest.user_id=s.user_id)
 ) then raise exception 'Agreement template does not match the acknowledged version'; end if;
 return new;
end; $$;
create trigger require_reviewed_agreement_template before insert on public.sandbox_document_jobs for each row execute function public.require_reviewed_agreement_template();

create function public.guard_reviewed_invitation_project() returns trigger
language plpgsql set search_path = '' as $$
begin
 if new.project_terms_id is distinct from old.project_terms_id and exists(select 1 from public.sandbox_term_reviews where invitation_id=old.id) then
   raise exception 'Reviewed invitation terms cannot be changed; issue a new invitation';
 end if;
 return new;
end; $$;
create trigger guard_reviewed_invitation_project before update of project_terms_id on public.investor_invitations for each row execute function public.guard_reviewed_invitation_project();

create function public.set_sandbox_invitation_project(p_invitation_id uuid,p_project_terms_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare invitation public.investor_invitations;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 select * into invitation from public.investor_invitations where id=p_invitation_id for update;
 if not found or invitation.status not in ('invited','consumed') or (invitation.status='invited' and invitation.expires_at <= now()) then raise exception 'Invitation is not available'; end if;
 if not exists(select 1 from public.sandbox_project_terms where id=p_project_terms_id) then raise exception 'Project terms not found'; end if;
 update public.investor_invitations set project_terms_id=p_project_terms_id,updated_at=now() where id=p_invitation_id;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
 values(auth.uid(),'admin','set_sandbox_invitation_project','investor_invitations',p_invitation_id,jsonb_build_object('project_terms_id',p_project_terms_id));
end; $$;
revoke all on function public.set_sandbox_invitation_project(uuid,uuid) from public,anon;
grant execute on function public.set_sandbox_invitation_project(uuid,uuid) to authenticated;

create function public.get_sandbox_invitation_terms(p_invitation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare invitation public.investor_invitations; result jsonb;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into invitation from public.investor_invitations where id=p_invitation_id and auth_user_id=auth.uid();
 if not found or invitation.status not in ('invited','consumed') or (invitation.status='invited' and invitation.expires_at <= now()) then raise exception 'Invitation is not available'; end if;
 select jsonb_build_object('project',jsonb_build_object('id',t.id,'project_reference',t.project_reference,'version',t.version,'project_name',t.project_name,'project_description',t.project_description,'project_location',t.project_location,'profit_share_basis_points',t.profit_share_basis_points,'capital_settlement_terms',t.capital_settlement_terms),
 'partner',jsonb_build_object('legal_name',b.legal_name,'entity_type',b.entity_type,'registered_address',b.registered_address,'representative_name',b.representative_name,'representative_designation',b.representative_designation,'beneficiary_name',b.beneficiary_name,'beneficiary_reference',b.beneficiary_reference,'authorized_to_represent',b.authorized_to_represent),
 'agreementTemplateVersion','agreement-v1','agreementTemplateSha256','3c8fbfcb89596c224a9e5e05d9db4e8f5563df586dead6a934920e7d785ce12e',
 'reviewed',exists(select 1 from public.sandbox_term_reviews r where r.invitation_id=invitation.id and r.project_terms_id=t.id and r.user_id=auth.uid()), 'reviewedAmountMinor',(select r.reviewed_amount_minor from public.sandbox_term_reviews r where r.invitation_id=invitation.id and r.project_terms_id=t.id and r.user_id=auth.uid() order by r.review_sequence desc limit 1)) into result
 from public.sandbox_project_terms t join public.sandbox_project_partners b on b.id=t.partner_version_id where t.id=invitation.project_terms_id and b.authorized_to_represent;
 return result;
end; $$;
revoke all on function public.get_sandbox_invitation_terms(uuid) from public,anon;
grant execute on function public.get_sandbox_invitation_terms(uuid) to authenticated;

create function public.review_sandbox_project_terms(p_invitation_id uuid,p_project_terms_id uuid,p_amount_minor bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare invitation public.investor_invitations;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into invitation from public.investor_invitations where id=p_invitation_id and auth_user_id=auth.uid() for update;
 if not found or invitation.status not in ('invited','consumed') or (invitation.status='invited' and invitation.expires_at <= now()) then raise exception 'Invitation is not available'; end if;
 if invitation.project_terms_id is null or invitation.project_terms_id is distinct from p_project_terms_id then raise exception 'Invitation project terms changed'; end if;
 if p_amount_minor is null or p_amount_minor not between 100000 and 100000000000 or (invitation.expected_amount_minor is not null and invitation.expected_amount_minor <> p_amount_minor) then raise exception 'Invalid reviewed amount'; end if;
 if not exists(select 1 from public.sandbox_project_terms t join public.sandbox_project_partners b on b.id=t.partner_version_id where t.id=invitation.project_terms_id and b.authorized_to_represent) then raise exception 'Authorized representation is required before review'; end if;
 if not exists(select 1 from public.investor_profiles p where p.user_id=auth.uid() and p.onboarding_status in ('details_submitted','correction_required')) then raise exception 'Complete personal details before reviewing terms'; end if;
 insert into public.sandbox_term_reviews(invitation_id,user_id,project_terms_id,reviewed_amount_minor) values(p_invitation_id,auth.uid(),p_project_terms_id,p_amount_minor);
end; $$;
revoke all on function public.review_sandbox_project_terms(uuid,uuid,bigint) from public,anon;
grant execute on function public.review_sandbox_project_terms(uuid,uuid,bigint) to authenticated;

create function public.bind_reviewed_terms_to_sandbox_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare invitation public.investor_invitations;
begin
 if new.invitation_id is null then raise exception 'New investments require an invitation and reviewed project terms'; end if;
 select * into invitation from public.investor_invitations where id=new.invitation_id and auth_user_id=new.user_id for update;
 if not found or invitation.project_terms_id is null or not exists(select 1 from public.sandbox_term_reviews r join public.sandbox_project_terms t on t.id=r.project_terms_id join public.sandbox_project_partners b on b.id=t.partner_version_id where r.invitation_id=invitation.id and r.user_id=new.user_id and r.project_terms_id=invitation.project_terms_id and r.reviewed_amount_minor=new.amount_minor and r.review_sequence=(select max(latest.review_sequence) from public.sandbox_term_reviews latest where latest.invitation_id=invitation.id and latest.user_id=new.user_id) and b.authorized_to_represent) then
   raise exception 'Review the assigned sandbox project terms before submitting';
 end if;
 new.project_terms_id:=invitation.project_terms_id;
 return new;
end; $$;
create trigger bind_reviewed_terms_to_sandbox_payment before insert on public.payment_submissions for each row execute function public.bind_reviewed_terms_to_sandbox_payment();

create function public.guard_payment_project_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if new.invitation_id is not null and (new.project_terms_id is distinct from old.project_terms_id or (new.status='verified' and not exists(select 1 from public.investor_invitations i join public.sandbox_term_reviews r on r.invitation_id=i.id and r.project_terms_id=i.project_terms_id and r.user_id=i.auth_user_id and r.reviewed_amount_minor=new.amount_minor and r.review_sequence=(select max(latest.review_sequence) from public.sandbox_term_reviews latest where latest.invitation_id=i.id and latest.user_id=i.auth_user_id) where i.id=new.invitation_id and i.project_terms_id=new.project_terms_id))) then
   raise exception 'Payment project must match the reviewed invitation terms';
 end if;
 return new;
end; $$;
create trigger guard_payment_project_change before update of project_terms_id,status on public.payment_submissions for each row execute function public.guard_payment_project_change();

create function public.guard_pending_investor_details() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if (old.onboarding_status='payment_verification_pending' or exists(select 1 from public.payment_submissions s where s.user_id=old.user_id and s.status in ('submitted','under_review'))) and (new.full_name,new.mobile,new.address,new.identity_type,new.masked_identity) is distinct from (old.full_name,old.mobile,old.address,old.identity_type,old.masked_identity) then
   raise exception 'Investor details cannot be modified while a payment is under review';
 end if;
 return new;
end; $$;
create trigger guard_pending_investor_details before update on public.investor_profiles for each row execute function public.guard_pending_investor_details();



-- Keep a reconciled test transaction unchanged; corrections are new submissions.
create trigger sandbox_reconciliation_immutable before update or delete on public.sandbox_payment_reconciliations for each row execute function public.prevent_sandbox_terms_mutation();

-- Only the trusted document renderer can create an attestation. Storing the
-- exact JSON avoids discrepancies between a JavaScript and SQL hash encoding.
create table public.sandbox_document_preflights (
 submission_id uuid primary key references public.payment_submissions(id) on delete restrict,
 actor_id uuid not null references auth.users(id) on delete restrict,
 snapshot jsonb not null, expires_at timestamptz not null, created_at timestamptz not null default now()
);
alter table public.sandbox_document_preflights enable row level security;
revoke all on public.sandbox_document_preflights from public,anon,authenticated;

create function public.get_sandbox_preflight_snapshot(p_submission_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
 select jsonb_build_object(
  'investor',jsonb_build_object('full_name',p.full_name,'identity_type',p.identity_type,'masked_identity',p.masked_identity,'address',p.address,'mobile',p.mobile,'email',u.email),
  'project',jsonb_build_object('project_name',t.project_name,'project_description',t.project_description,'project_reference',t.project_reference,'project_location',t.project_location,'profit_share_basis_points',t.profit_share_basis_points,'capital_settlement_terms',t.capital_settlement_terms),
  'partner',jsonb_build_object('legal_name',b.legal_name,'entity_type',b.entity_type,'registered_address',b.registered_address,'representative_name',b.representative_name,'representative_designation',b.representative_designation,'beneficiary_name',b.beneficiary_name,'beneficiary_reference',b.beneficiary_reference,'authorized_to_represent',b.authorized_to_represent),
  'payment',jsonb_build_object('reference',r.reference,'amount_minor',r.amount_minor,'received_on',r.received_on)) into result
 from public.payment_submissions s join public.sandbox_payment_reconciliations r on r.submission_id=s.id and r.reference=s.synthetic_reference and r.amount_minor=s.amount_minor
 join public.sandbox_project_terms t on t.id=s.project_terms_id join public.sandbox_project_partners b on b.id=t.partner_version_id and b.authorized_to_represent
 join public.investor_profiles p on p.user_id=s.user_id join auth.users u on u.id=p.user_id
 where s.id=p_submission_id and s.environment='sandbox' and s.status in ('submitted','under_review');
 if result is null then raise exception 'Sandbox preflight data unavailable'; end if;
 return result;
end; $$;
revoke all on function public.get_sandbox_preflight_snapshot(uuid) from public,anon,authenticated;
grant execute on function public.get_sandbox_preflight_snapshot(uuid) to service_role;

create function public.attest_sandbox_document_preflight(p_submission_id uuid,p_snapshot jsonb,p_actor_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare submission public.payment_submissions;
begin
 select * into submission from public.payment_submissions where id=p_submission_id for update;
 if not found or p_actor_id is null or p_snapshot is null then raise exception 'Invalid sandbox preflight'; end if;
 perform 1 from public.investor_profiles where user_id=submission.user_id for update;
 perform 1 from auth.users where id=submission.user_id for update;
 if public.get_sandbox_preflight_snapshot(p_submission_id) is distinct from p_snapshot then raise exception 'Sandbox application changed during preflight'; end if;
 insert into public.sandbox_document_preflights(submission_id,actor_id,snapshot,expires_at) values(p_submission_id,p_actor_id,p_snapshot,now()+interval '5 minutes')
 on conflict(submission_id) do update set actor_id=excluded.actor_id,snapshot=excluded.snapshot,expires_at=excluded.expires_at,created_at=now();
end; $$;
revoke all on function public.attest_sandbox_document_preflight(uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.attest_sandbox_document_preflight(uuid,jsonb,uuid) to service_role;

create function public.require_sandbox_document_preflight() returns trigger
language plpgsql security definer set search_path = '' as $$
declare preflight public.sandbox_document_preflights;
begin
 if new.source_payment_submission_id is null then return new; end if;
 perform 1 from public.investor_profiles where user_id=new.user_id for update;
 perform 1 from auth.users where id=new.user_id for update;
 select * into preflight from public.sandbox_document_preflights where submission_id=new.source_payment_submission_id for update;
 if not found or preflight.actor_id is distinct from auth.uid() or preflight.expires_at <= now()
   or preflight.snapshot is distinct from public.get_sandbox_preflight_snapshot(new.source_payment_submission_id) then
   raise exception 'Valid sandbox document preflight required';
 end if;
 delete from public.sandbox_document_preflights where submission_id=new.source_payment_submission_id;
 return new;
end; $$;
create trigger require_sandbox_document_preflight before insert on public.investment_records for each row execute function public.require_sandbox_document_preflight();
