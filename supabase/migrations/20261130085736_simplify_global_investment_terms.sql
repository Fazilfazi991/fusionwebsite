-- Global sandbox terms are append-only. Existing project-linked records remain intact.
create table public.sandbox_global_terms (
 id uuid primary key default gen_random_uuid(), version integer not null unique check(version > 0),
 company_name text not null check(lower(trim(company_name))='fusion ventures fz llc'),
 company_address text check(company_address is null or length(trim(company_address)) between 1 and 500),
 whatsapp_number text not null check(whatsapp_number ~ '^\+[1-9][0-9]{7,14}$'),
 minimum_amount_minor bigint not null check(minimum_amount_minor between 100000 and 100000000000),
 period_days integer not null default 30 check(period_days=30),
 profit_share_basis_points integer not null check(profit_share_basis_points between 0 and 10000),
 capital_settlement_terms text not null check(length(trim(capital_settlement_terms)) between 1 and 500),
 created_by uuid not null references auth.users(id), created_at timestamptz not null default now()
);
alter table public.sandbox_global_terms enable row level security;
revoke all on public.sandbox_global_terms from public,anon,authenticated;
grant select on public.sandbox_global_terms to authenticated;
create policy sandbox_global_terms_admin_read on public.sandbox_global_terms for select to authenticated using ((select public.is_investment_admin()));
create trigger sandbox_global_terms_immutable before update or delete on public.sandbox_global_terms for each row execute function public.prevent_sandbox_terms_mutation();

create function public.save_sandbox_global_terms(p_company_name text,p_company_address text,p_whatsapp_number text,p_minimum_amount_minor bigint,p_profit_share_basis_points integer,p_capital_settlement_terms text) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid; next_version integer;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 if length(trim(coalesce(p_company_name,''))) not between 1 and 120 or (p_company_address is not null and length(trim(p_company_address)) not between 1 and 500)
 or coalesce(p_whatsapp_number,'') !~ '^\+[1-9][0-9]{7,14}$' or p_minimum_amount_minor not between 100000 and 100000000000
 or p_profit_share_basis_points not between 0 and 10000 or length(trim(coalesce(p_capital_settlement_terms,''))) not between 1 and 500 then raise exception 'Complete valid global sandbox terms required'; end if;
 perform pg_advisory_xact_lock(hashtext('sandbox_global_terms'));
 select coalesce(max(version),0)+1 into next_version from public.sandbox_global_terms;
 insert into public.sandbox_global_terms(version,company_name,company_address,whatsapp_number,minimum_amount_minor,profit_share_basis_points,capital_settlement_terms,created_by)
 values(next_version,trim(p_company_name),nullif(trim(p_company_address),''),p_whatsapp_number,p_minimum_amount_minor,p_profit_share_basis_points,trim(p_capital_settlement_terms),auth.uid()) returning id into result;
 update public.investor_invitations i set global_terms_id=result,updated_at=now()
 where i.global_terms_id is null and i.project_terms_id is null and i.status='invited' and i.expires_at>now()
   and not exists(select 1 from public.sandbox_term_reviews r where r.invitation_id=i.id);
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(auth.uid(),'admin','create_sandbox_global_terms','sandbox_global_terms',result,jsonb_build_object('version',next_version));
 return result;
end; $$;
revoke all on function public.save_sandbox_global_terms(text,text,text,bigint,integer,text) from public,anon;
grant execute on function public.save_sandbox_global_terms(text,text,text,bigint,integer,text) to authenticated;

alter table public.investor_invitations add column global_terms_id uuid references public.sandbox_global_terms(id) on delete restrict;
alter table public.payment_submissions add column global_terms_id uuid references public.sandbox_global_terms(id) on delete restrict;
alter table public.sandbox_investment_snapshots alter column project_terms_id drop not null;
alter table public.sandbox_investment_snapshots alter column partner_version_id drop not null;
alter table public.sandbox_investment_snapshots add column global_terms_id uuid references public.sandbox_global_terms(id) on delete restrict;
grant select(global_terms_id) on public.investor_invitations,public.payment_submissions to service_role;
grant select(investment_reference) on public.investment_records to service_role;

-- Only non-sensitive programme information is displayed on the landing page.
create function public.get_public_sandbox_terms() returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('minimumAmountMinor', minimum_amount_minor, 'periodDays', period_days,
   'profitShareBasisPoints', profit_share_basis_points, 'whatsappNumber', whatsapp_number)
 from public.sandbox_global_terms order by version desc limit 1
$$;
revoke all on function public.get_public_sandbox_terms() from public;
grant execute on function public.get_public_sandbox_terms() to anon,authenticated;
grant select(global_terms_id) on public.investor_invitations,public.payment_submissions to authenticated;
create table public.sandbox_global_term_reviews (
 id uuid primary key default gen_random_uuid(), review_sequence bigint generated always as identity unique,
 invitation_id uuid not null references public.investor_invitations(id) on delete restrict,
 user_id uuid not null references public.investor_profiles(user_id) on delete restrict,
 global_terms_id uuid not null references public.sandbox_global_terms(id) on delete restrict,
 reviewed_amount_minor bigint not null check(reviewed_amount_minor between 100000 and 100000000000),
 agreement_template_version text not null default 'agreement-sandbox-v2' check(agreement_template_version='agreement-sandbox-v2'),
 agreement_template_sha256 text not null default '87b8a7fdd449c9e375db91a60fae62e8c930050e8406651b4731d3374b88afde' check(agreement_template_sha256='87b8a7fdd449c9e375db91a60fae62e8c930050e8406651b4731d3374b88afde'),
 reviewed_at timestamptz not null default clock_timestamp()
);
alter table public.sandbox_global_term_reviews enable row level security;
revoke all on public.sandbox_global_term_reviews from public,anon,authenticated;
grant select on public.sandbox_global_term_reviews to authenticated;
create policy sandbox_global_reviews_read on public.sandbox_global_term_reviews for select to authenticated using ((select public.is_investment_admin()) or user_id=(select auth.uid()));
create trigger sandbox_global_reviews_immutable before update or delete on public.sandbox_global_term_reviews for each row execute function public.prevent_sandbox_terms_mutation();

-- Invitations are automatically bound to the latest global version at creation.
create function public.bind_invitation_global_terms() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.project_terms_id is null then
  select id into new.global_terms_id from public.sandbox_global_terms order by version desc limit 1;
  if new.global_terms_id is null then raise exception 'Global sandbox terms must be configured first'; end if;
 elsif new.global_terms_id is not null then
  raise exception 'Choose one terms version';
 end if;
 return new;
end; $$;
create trigger bind_invitation_global_terms before insert on public.investor_invitations for each row execute function public.bind_invitation_global_terms();
create function public.guard_invitation_global_terms() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.global_terms_id is distinct from old.global_terms_id and exists(select 1 from public.sandbox_global_term_reviews where invitation_id=old.id) then raise exception 'Reviewed terms are immutable'; end if;
 return new;
end; $$;
create trigger guard_invitation_global_terms before update of global_terms_id on public.investor_invitations for each row execute function public.guard_invitation_global_terms();

create or replace function public.guard_reviewed_invitation_project() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.project_terms_id is not null and new.global_terms_id is not null then raise exception 'Global invitations cannot have project-specific terms'; end if;
 if new.project_terms_id is distinct from old.project_terms_id and exists(select 1 from public.sandbox_term_reviews where invitation_id=old.id) then raise exception 'Reviewed invitation terms cannot be changed'; end if;
 return new;
end; $$;

create function public.get_sandbox_global_invitation_terms(p_invitation_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare invitation public.investor_invitations; result jsonb;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into invitation from public.investor_invitations where id=p_invitation_id and auth_user_id=auth.uid();
 if not found or invitation.status not in ('invited','consumed') or (invitation.status='invited' and invitation.expires_at<=now()) then raise exception 'Invitation is not available'; end if;
 select jsonb_build_object('terms',jsonb_build_object('id',t.id,'version',t.version,'company_name',t.company_name,'company_address',t.company_address,'whatsapp_number',t.whatsapp_number,'minimum_amount_minor',t.minimum_amount_minor,'period_days',t.period_days,'profit_share_basis_points',t.profit_share_basis_points,'capital_settlement_terms',t.capital_settlement_terms),
 'agreementTemplateVersion','agreement-sandbox-v2','agreementTemplateSha256','87b8a7fdd449c9e375db91a60fae62e8c930050e8406651b4731d3374b88afde',
 'reviewedAmountMinor',(select r.reviewed_amount_minor from public.sandbox_global_term_reviews r where r.invitation_id=invitation.id and r.user_id=auth.uid() order by r.review_sequence desc limit 1)) into result
 from public.sandbox_global_terms t where t.id=invitation.global_terms_id;
 return result;
end; $$;
revoke all on function public.get_sandbox_global_invitation_terms(uuid) from public,anon;
grant execute on function public.get_sandbox_global_invitation_terms(uuid) to authenticated;

create function public.review_sandbox_global_terms(p_invitation_id uuid,p_global_terms_id uuid,p_amount_minor bigint) returns void
language plpgsql security definer set search_path='' as $$
declare invitation public.investor_invitations; minimum bigint;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into invitation from public.investor_invitations where id=p_invitation_id and auth_user_id=auth.uid() for update;
 if not found or invitation.status not in ('invited','consumed') or (invitation.status='invited' and invitation.expires_at<=now()) or invitation.global_terms_id is distinct from p_global_terms_id then raise exception 'Invitation terms unavailable'; end if;
 select minimum_amount_minor into minimum from public.sandbox_global_terms where id=p_global_terms_id;
 if minimum is null or p_amount_minor is null or p_amount_minor not between minimum and 100000000000 or (invitation.expected_amount_minor is not null and invitation.expected_amount_minor<>p_amount_minor) then raise exception 'Invalid reviewed amount'; end if;
 if not exists(select 1 from public.investor_profiles p where p.user_id=auth.uid() and p.onboarding_status in ('details_submitted','correction_required')) then raise exception 'Complete personal details first'; end if;
 insert into public.sandbox_global_term_reviews(invitation_id,user_id,global_terms_id,reviewed_amount_minor) values(invitation.id,auth.uid(),p_global_terms_id,p_amount_minor);
end; $$;
revoke all on function public.review_sandbox_global_terms(uuid,uuid,bigint) from public,anon;
grant execute on function public.review_sandbox_global_terms(uuid,uuid,bigint) to authenticated;
-- Bind new global applications to the exact latest acknowledged terms and amount.
create or replace function public.bind_reviewed_terms_to_sandbox_payment() returns trigger
language plpgsql security definer set search_path='' as $$
declare invitation public.investor_invitations;
begin
 if new.invitation_id is null then raise exception 'New investments require an invitation and reviewed terms'; end if;
 select * into invitation from public.investor_invitations where id=new.invitation_id and auth_user_id=new.user_id for update;
 if not found then raise exception 'Invitation unavailable'; end if;
 if invitation.global_terms_id is not null then
  if not exists(select 1 from public.sandbox_global_term_reviews r join public.sandbox_global_terms t on t.id=r.global_terms_id where r.invitation_id=invitation.id and r.user_id=new.user_id and r.global_terms_id=invitation.global_terms_id and r.reviewed_amount_minor=new.amount_minor and new.amount_minor>=t.minimum_amount_minor and r.review_sequence=(select max(z.review_sequence) from public.sandbox_global_term_reviews z where z.invitation_id=invitation.id and z.user_id=new.user_id)) then raise exception 'Review global sandbox terms before submitting'; end if;
  new.global_terms_id:=invitation.global_terms_id; new.project_terms_id:=null;
 else
  if invitation.project_terms_id is null or not exists(select 1 from public.sandbox_term_reviews r join public.sandbox_project_terms t on t.id=r.project_terms_id join public.sandbox_project_partners b on b.id=t.partner_version_id where r.invitation_id=invitation.id and r.user_id=new.user_id and r.project_terms_id=invitation.project_terms_id and r.reviewed_amount_minor=new.amount_minor and r.review_sequence=(select max(z.review_sequence) from public.sandbox_term_reviews z where z.invitation_id=invitation.id and z.user_id=new.user_id) and b.authorized_to_represent) then raise exception 'Review invitation terms before submitting'; end if;
  new.project_terms_id:=invitation.project_terms_id;
 end if;
 return new;
end; $$;

create or replace function public.guard_payment_project_change() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.global_terms_id is distinct from old.global_terms_id then raise exception 'Payment terms version is immutable'; end if;
 if old.global_terms_id is not null then
  if new.global_terms_id is distinct from old.global_terms_id or new.project_terms_id is distinct from old.project_terms_id or (new.status='verified' and not exists(select 1 from public.investor_invitations i join public.sandbox_global_term_reviews r on r.invitation_id=i.id and r.global_terms_id=i.global_terms_id and r.user_id=i.auth_user_id and r.reviewed_amount_minor=new.amount_minor and r.review_sequence=(select max(z.review_sequence) from public.sandbox_global_term_reviews z where z.invitation_id=i.id and z.user_id=i.auth_user_id) where i.id=new.invitation_id and i.global_terms_id=new.global_terms_id)) then raise exception 'Payment must match the reviewed global terms'; end if;
 elsif new.invitation_id is not null and (new.project_terms_id is distinct from old.project_terms_id or (new.status='verified' and not exists(select 1 from public.investor_invitations i join public.sandbox_term_reviews r on r.invitation_id=i.id and r.project_terms_id=i.project_terms_id and r.user_id=i.auth_user_id and r.reviewed_amount_minor=new.amount_minor and r.review_sequence=(select max(z.review_sequence) from public.sandbox_term_reviews z where z.invitation_id=i.id and z.user_id=i.auth_user_id) where i.id=new.invitation_id and i.project_terms_id=new.project_terms_id))) then raise exception 'Payment must match the reviewed invitation terms'; end if;
 return new;
end; $$;
-- Include global_terms_id in the immutability trigger's event list.
drop trigger guard_payment_project_change on public.payment_submissions;
create trigger guard_payment_project_change before update of project_terms_id,global_terms_id,status on public.payment_submissions for each row execute function public.guard_payment_project_change();

create or replace function public.require_sandbox_project_reconciliation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.status='verified' and old.status is distinct from 'verified' then
  if new.environment<>'sandbox' or (new.global_terms_id is null and (new.project_terms_id is null or not exists(select 1 from public.sandbox_project_terms where id=new.project_terms_id))) or (new.global_terms_id is not null and not exists(select 1 from public.sandbox_global_terms where id=new.global_terms_id)) then raise exception 'Configured sandbox terms required'; end if;
  if not exists(select 1 from public.sandbox_payment_reconciliations r where r.submission_id=new.id and r.reference=new.synthetic_reference and r.amount_minor=new.amount_minor) then raise exception 'Independent sandbox reconciliation required'; end if;
  if not exists(select 1 from public.investor_profiles p where p.user_id=new.user_id and length(trim(p.address))>0) then raise exception 'Investor address required'; end if;
 end if;
 return new;
end; $$;

create or replace function public.prepare_sandbox_investment_snapshot() returns trigger
language plpgsql security definer set search_path='' as $$
declare submission public.payment_submissions; reconciliation public.sandbox_payment_reconciliations; project public.sandbox_project_terms; partner public.sandbox_project_partners; profile public.investor_profiles; investor_email text;
begin
 if new.source_payment_submission_id is null then return new; end if;
 select * into submission from public.payment_submissions where id=new.source_payment_submission_id;
 select * into reconciliation from public.sandbox_payment_reconciliations where submission_id=submission.id;
 select * into profile from public.investor_profiles where user_id=new.user_id;
 select email into investor_email from auth.users where id=new.user_id;
 if submission.environment is distinct from 'sandbox' or submission.user_id is distinct from new.user_id or submission.amount_minor is distinct from new.principal_minor or reconciliation.submission_id is null or reconciliation.reference is distinct from submission.synthetic_reference or reconciliation.amount_minor is distinct from submission.amount_minor or nullif(trim(profile.address),'') is null or nullif(trim(profile.full_name),'') is null or nullif(trim(profile.mobile),'') is null or nullif(trim(investor_email),'') is null then raise exception 'Complete investor and reconciliation data required'; end if;
 if submission.global_terms_id is not null then
  if not exists(select 1 from public.sandbox_global_terms where id=submission.global_terms_id) then raise exception 'Global sandbox terms unavailable'; end if;
 else
  select * into project from public.sandbox_project_terms where id=submission.project_terms_id;
  select * into partner from public.sandbox_project_partners where id=project.partner_version_id;
  if project.id is null or partner.id is null or not partner.authorized_to_represent then raise exception 'Legacy project authorization required'; end if;
 end if;
 new.started_at:=reconciliation.received_on::timestamp at time zone 'Asia/Kolkata';
 new.matures_at:=(reconciliation.received_on+30)::timestamp at time zone 'Asia/Kolkata';
 return new;
end; $$;

create or replace function public.store_sandbox_investment_snapshot() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.source_payment_submission_id is null then return new; end if;
 if exists(select 1 from public.payment_submissions where id=new.source_payment_submission_id and global_terms_id is not null) then
  insert into public.sandbox_investment_snapshots(investment_id,user_id,global_terms_id,snapshot)
  select new.id,new.user_id,t.id,jsonb_build_object('investor',jsonb_build_object('full_name',p.full_name,'identity_type',p.identity_type,'masked_identity',p.masked_identity,'address',p.address,'mobile',p.mobile,'email',u.email),
   'company',jsonb_build_object('name',t.company_name,'address',t.company_address),
   'terms',jsonb_build_object('minimum_amount_minor',t.minimum_amount_minor,'period_days',t.period_days,'profit_share_basis_points',t.profit_share_basis_points,'capital_settlement_terms',t.capital_settlement_terms),
   'payment',jsonb_build_object('reference',r.reference,'amount_minor',r.amount_minor,'received_on',r.received_on),'agreement_date',(now() at time zone 'Asia/Kolkata')::date)
  from public.payment_submissions s join public.sandbox_payment_reconciliations r on r.submission_id=s.id join public.sandbox_global_terms t on t.id=s.global_terms_id join public.investor_profiles p on p.user_id=s.user_id join auth.users u on u.id=p.user_id where s.id=new.source_payment_submission_id;
 else
  insert into public.sandbox_investment_snapshots(investment_id,user_id,project_terms_id,partner_version_id,snapshot)
  select new.id,new.user_id,t.id,b.id,jsonb_build_object('investor',jsonb_build_object('full_name',p.full_name,'identity_type',p.identity_type,'masked_identity',p.masked_identity,'address',p.address,'mobile',p.mobile,'email',u.email),
   'project',jsonb_build_object('project_name',t.project_name,'project_description',t.project_description,'project_reference',t.project_reference,'project_location',t.project_location,'profit_share_basis_points',t.profit_share_basis_points,'capital_settlement_terms',t.capital_settlement_terms),
   'partner',jsonb_build_object('legal_name',b.legal_name,'entity_type',b.entity_type,'registered_address',b.registered_address,'representative_name',b.representative_name,'representative_designation',b.representative_designation,'beneficiary_name',b.beneficiary_name,'beneficiary_reference',b.beneficiary_reference,'authorized_to_represent',b.authorized_to_represent),
   'payment',jsonb_build_object('reference',r.reference,'amount_minor',r.amount_minor,'received_on',r.received_on),'agreement_date',(now() at time zone 'Asia/Kolkata')::date)
  from public.payment_submissions s join public.sandbox_payment_reconciliations r on r.submission_id=s.id join public.sandbox_project_terms t on t.id=s.project_terms_id join public.sandbox_project_partners b on b.id=t.partner_version_id join public.investor_profiles p on p.user_id=s.user_id join auth.users u on u.id=p.user_id where s.id=new.source_payment_submission_id;
 end if;
 if not found then raise exception 'Could not store investment snapshot'; end if;
 return new;
end; $$;
create or replace function public.get_sandbox_preflight_snapshot(p_submission_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 select jsonb_build_object('investor',jsonb_build_object('full_name',p.full_name,'identity_type',p.identity_type,'masked_identity',p.masked_identity,'address',p.address,'mobile',p.mobile,'email',u.email),
  'company',jsonb_build_object('name',t.company_name,'address',t.company_address),
  'terms',jsonb_build_object('minimum_amount_minor',t.minimum_amount_minor,'period_days',t.period_days,'profit_share_basis_points',t.profit_share_basis_points,'capital_settlement_terms',t.capital_settlement_terms),
  'payment',jsonb_build_object('reference',r.reference,'amount_minor',r.amount_minor,'received_on',r.received_on)) into result
 from public.payment_submissions s join public.sandbox_payment_reconciliations r on r.submission_id=s.id and r.reference=s.synthetic_reference and r.amount_minor=s.amount_minor
 join public.sandbox_global_terms t on t.id=s.global_terms_id join public.investor_profiles p on p.user_id=s.user_id join auth.users u on u.id=p.user_id
 where s.id=p_submission_id and s.environment='sandbox' and s.status in ('submitted','under_review');
 if result is null then
  select jsonb_build_object('investor',jsonb_build_object('full_name',p.full_name,'identity_type',p.identity_type,'masked_identity',p.masked_identity,'address',p.address,'mobile',p.mobile,'email',u.email),
   'project',jsonb_build_object('project_name',t.project_name,'project_description',t.project_description,'project_reference',t.project_reference,'project_location',t.project_location,'profit_share_basis_points',t.profit_share_basis_points,'capital_settlement_terms',t.capital_settlement_terms),
   'partner',jsonb_build_object('legal_name',b.legal_name,'entity_type',b.entity_type,'registered_address',b.registered_address,'representative_name',b.representative_name,'representative_designation',b.representative_designation,'beneficiary_name',b.beneficiary_name,'beneficiary_reference',b.beneficiary_reference,'authorized_to_represent',b.authorized_to_represent),
   'payment',jsonb_build_object('reference',r.reference,'amount_minor',r.amount_minor,'received_on',r.received_on)) into result
  from public.payment_submissions s join public.sandbox_payment_reconciliations r on r.submission_id=s.id and r.reference=s.synthetic_reference and r.amount_minor=s.amount_minor
  join public.sandbox_project_terms t on t.id=s.project_terms_id join public.sandbox_project_partners b on b.id=t.partner_version_id and b.authorized_to_represent join public.investor_profiles p on p.user_id=s.user_id join auth.users u on u.id=p.user_id
  where s.id=p_submission_id and s.environment='sandbox' and s.status in ('submitted','under_review');
 end if;
 if result is null then raise exception 'Sandbox preflight data unavailable'; end if;
 return result;
end; $$;

create or replace function public.queue_sandbox_document_job() returns trigger
language plpgsql security definer set search_path='' as $$
declare is_global boolean;
begin
 if new.environment='sandbox' and new.investment_id is not null and new.document_type in ('agreement','payment_receipt') and exists(select 1 from public.sandbox_investment_snapshots where investment_id=new.investment_id) then
  select global_terms_id is not null into is_global from public.sandbox_investment_snapshots where investment_id=new.investment_id;
  insert into public.sandbox_document_jobs(investment_id,document_id,template_version,template_sha256)
  values(new.investment_id,new.id,
   case when is_global and new.document_type='agreement' then 'agreement-sandbox-v2' when is_global then 'receipt-sandbox-v2' when new.document_type='agreement' then 'agreement-v1' else 'receipt-v1' end,
   case when is_global and new.document_type='agreement' then '87b8a7fdd449c9e375db91a60fae62e8c930050e8406651b4731d3374b88afde' when is_global then '9d52a35f33862f3609c2ba615fc4313ffda558a763ce7aab9a3a43958e66326f' when new.document_type='agreement' then '3c8fbfcb89596c224a9e5e05d9db4e8f5563df586dead6a934920e7d785ce12e' else '8239985ab1a1719699acfa3230ddbab36cc39fb8b2527185a563a5f3017afa0d' end)
  on conflict(document_id) do nothing;
 end if;
 return new;
end; $$;

create or replace function public.require_reviewed_agreement_template() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.template_version='agreement-sandbox-v2' and not exists(select 1 from public.investment_records i join public.payment_submissions s on s.id=i.source_payment_submission_id join public.sandbox_global_term_reviews r on r.invitation_id=s.invitation_id and r.user_id=s.user_id and r.global_terms_id=s.global_terms_id and r.reviewed_amount_minor=s.amount_minor where i.id=new.investment_id and r.agreement_template_version=new.template_version and r.agreement_template_sha256=new.template_sha256 and r.review_sequence=(select max(z.review_sequence) from public.sandbox_global_term_reviews z where z.invitation_id=s.invitation_id and z.user_id=s.user_id)) then raise exception 'Agreement template does not match acknowledged version'; end if;
 if new.template_version='agreement-v1' and not exists(select 1 from public.investment_records i join public.payment_submissions s on s.id=i.source_payment_submission_id join public.sandbox_term_reviews r on r.invitation_id=s.invitation_id and r.user_id=s.user_id and r.project_terms_id=s.project_terms_id and r.reviewed_amount_minor=s.amount_minor where i.id=new.investment_id and r.agreement_template_version=new.template_version and r.agreement_template_sha256=new.template_sha256 and r.review_sequence=(select max(z.review_sequence) from public.sandbox_term_reviews z where z.invitation_id=s.invitation_id and z.user_id=s.user_id)) then raise exception 'Agreement template does not match acknowledged version'; end if;
 return new;
end; $$;
