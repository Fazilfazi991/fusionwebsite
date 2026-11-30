-- Sandbox-only prerequisites. No project, partner, amount or reconciliation is fabricated.
alter table public.investor_profiles add column address text check (address is null or length(address) between 1 and 500);
grant select(address), update(address) on public.investor_profiles to service_role;

create table public.sandbox_project_partners (
 id uuid primary key default gen_random_uuid(), legal_name text not null check (length(trim(legal_name)) > 0),
 entity_type text not null check (length(trim(entity_type)) > 0), registered_address text not null check (length(trim(registered_address)) > 0),
 representative_name text not null check (length(trim(representative_name)) > 0), representative_designation text not null check (length(trim(representative_designation)) > 0),
 beneficiary_name text not null check (length(trim(beneficiary_name)) > 0), beneficiary_reference text not null check (length(trim(beneficiary_reference)) > 0), authorized_to_represent boolean not null default false,
 version integer not null check (version > 0), created_by uuid not null references auth.users(id), created_at timestamptz not null default now()
);
create table public.sandbox_project_terms (
 id uuid primary key default gen_random_uuid(), project_reference text not null check(length(trim(project_reference)) > 0),
 version integer not null check(version > 0), project_name text not null check(length(trim(project_name)) > 0),
 project_description text not null check(length(trim(project_description)) > 0), project_location text not null check(length(trim(project_location)) > 0),
 profit_share_basis_points integer not null check(profit_share_basis_points between 0 and 10000),
 capital_settlement_terms text not null check(length(trim(capital_settlement_terms)) > 0),
 partner_version_id uuid not null references public.sandbox_project_partners(id) on delete restrict,
 created_by uuid not null references auth.users(id), created_at timestamptz not null default now(), unique(project_reference,version)
);
alter table public.payment_submissions add column project_terms_id uuid references public.sandbox_project_terms(id) on delete restrict;
create table public.sandbox_payment_reconciliations (
 submission_id uuid primary key references public.payment_submissions(id) on delete restrict,
 reference text not null, amount_minor bigint not null check (amount_minor > 0), received_on date not null,
 evidence_note text not null check(length(trim(evidence_note)) between 10 and 1000),
 reconciled_by uuid not null references auth.users(id), reconciled_at timestamptz not null default now()
);
create table public.sandbox_investment_snapshots (
 investment_id uuid primary key references public.investment_records(id) on delete restrict,
 user_id uuid not null references public.investor_profiles(user_id) on delete restrict,
 project_terms_id uuid not null references public.sandbox_project_terms(id) on delete restrict,
 partner_version_id uuid not null references public.sandbox_project_partners(id) on delete restrict,
 snapshot jsonb not null, created_at timestamptz not null default now()
);
alter table public.sandbox_project_partners enable row level security;
alter table public.sandbox_project_terms enable row level security;
alter table public.sandbox_payment_reconciliations enable row level security;
alter table public.sandbox_investment_snapshots enable row level security;
revoke all on public.sandbox_project_partners, public.sandbox_project_terms, public.sandbox_payment_reconciliations, public.sandbox_investment_snapshots from public,anon,authenticated;
grant select,insert on public.sandbox_project_partners, public.sandbox_project_terms to authenticated;
grant select on public.sandbox_payment_reconciliations, public.sandbox_investment_snapshots to authenticated;
create policy sandbox_partner_admin_select on public.sandbox_project_partners for select to authenticated using ((select public.is_investment_admin()));
create policy sandbox_partner_admin_insert on public.sandbox_project_partners for insert to authenticated with check ((select public.is_investment_admin()) and created_by=(select auth.uid()));
create policy sandbox_project_admin_select on public.sandbox_project_terms for select to authenticated using ((select public.is_investment_admin()));
create policy sandbox_project_admin_insert on public.sandbox_project_terms for insert to authenticated with check ((select public.is_investment_admin()) and created_by=(select auth.uid()));
create policy sandbox_reconciliation_admin_select on public.sandbox_payment_reconciliations for select to authenticated using ((select public.is_investment_admin()));
create policy sandbox_snapshots_read on public.sandbox_investment_snapshots for select to authenticated using ((select public.is_investment_admin()) or ((select auth.uid())=user_id and exists(select 1 from public.investor_profiles p where p.user_id=(select auth.uid()) and p.account_status='active' and p.onboarding_status='active')));

create function public.assign_sandbox_project(p_submission_id uuid,p_project_terms_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare submission public.payment_submissions;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 select * into submission from public.payment_submissions where id=p_submission_id for update;
 if not found or submission.environment <> 'sandbox' or submission.status not in ('submitted','under_review') then raise exception 'Submission not available'; end if;
 if not exists(select 1 from public.sandbox_project_terms where id=p_project_terms_id) then raise exception 'Project terms not found'; end if;
 update public.payment_submissions set project_terms_id=p_project_terms_id where id=p_submission_id;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
 values(auth.uid(),'admin','assign_sandbox_project','payment_submissions',p_submission_id,jsonb_build_object('project_terms_id',p_project_terms_id));
end; $$;
revoke all on function public.assign_sandbox_project(uuid,uuid) from public,anon;
grant execute on function public.assign_sandbox_project(uuid,uuid) to authenticated;

create function public.record_sandbox_reconciliation(p_submission_id uuid,p_received_on date,p_evidence_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare submission public.payment_submissions; existing public.sandbox_payment_reconciliations;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 select * into submission from public.payment_submissions where id=p_submission_id for update;
 if not found or submission.environment <> 'sandbox' or submission.status not in ('submitted','under_review') then raise exception 'Submission not available'; end if;
 if submission.synthetic_reference is null or trim(submission.synthetic_reference) = '' then raise exception 'A test reference is required'; end if;
 if p_received_on is null or p_received_on > (now() at time zone 'Asia/Kolkata')::date or p_received_on < ((now() at time zone 'Asia/Kolkata')::date - 365) then raise exception 'Invalid simulated receipt date'; end if;
 if p_evidence_note is null or length(trim(p_evidence_note)) not between 10 and 1000 then raise exception 'Describe the independent sandbox reconciliation source'; end if;
 select * into existing from public.sandbox_payment_reconciliations where submission_id=p_submission_id;
 if found then
   if existing.reference=submission.synthetic_reference and existing.amount_minor=submission.amount_minor and existing.received_on=p_received_on and existing.evidence_note=trim(p_evidence_note) then return; end if;
   raise exception 'A reconciliation already exists for this submission';
 end if;
 insert into public.sandbox_payment_reconciliations(submission_id,reference,amount_minor,received_on,evidence_note,reconciled_by)
 values(p_submission_id,submission.synthetic_reference,submission.amount_minor,p_received_on,trim(p_evidence_note),auth.uid());
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
 values(auth.uid(),'admin','record_sandbox_reconciliation','payment_submissions',p_submission_id,jsonb_build_object('received_on',p_received_on,'environment','sandbox'));
end; $$;
revoke all on function public.record_sandbox_reconciliation(uuid,date,text) from public,anon;
grant execute on function public.record_sandbox_reconciliation(uuid,date,text) to authenticated;

create function public.require_sandbox_project_reconciliation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if new.status='verified' and old.status is distinct from 'verified' then
   if new.environment <> 'sandbox' or new.project_terms_id is null or not exists(select 1 from public.sandbox_project_terms where id=new.project_terms_id) then raise exception 'Configured project terms required'; end if;
   if not exists(select 1 from public.sandbox_payment_reconciliations r where r.submission_id=new.id and r.reference=new.synthetic_reference and r.amount_minor=new.amount_minor) then raise exception 'Independent sandbox reconciliation required'; end if;
   if not exists(select 1 from public.investor_profiles p where p.user_id=new.user_id and length(trim(p.address)) > 0) then raise exception 'Investor address required'; end if;
 end if;
 return new;
end; $$;
create trigger require_sandbox_project_reconciliation before update of status on public.payment_submissions for each row execute function public.require_sandbox_project_reconciliation();

-- The legacy RPC credited 20% of principal without project accounting. Disable it,
-- and reinvestments without project snapshots, until verified project allocation exists.
revoke execute on function public.settle_matured_sandbox_investment(uuid) from authenticated;
revoke execute on function public.request_sandbox_reinvestment(bigint,uuid) from authenticated;

-- The approved cycle uses the independently reconciled test date, not the time
-- the administrator clicked approval. Insertion and snapshot creation are part
-- of the same transaction as the existing idempotent verification RPC.
create function public.prepare_sandbox_investment_snapshot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare submission public.payment_submissions; reconciliation public.sandbox_payment_reconciliations;
 project public.sandbox_project_terms; partner public.sandbox_project_partners; profile public.investor_profiles; investor_email text;
begin
 if new.source_payment_submission_id is null then return new; end if;
 select * into submission from public.payment_submissions where id=new.source_payment_submission_id;
 select * into reconciliation from public.sandbox_payment_reconciliations where submission_id=submission.id;
 select * into project from public.sandbox_project_terms where id=submission.project_terms_id;
 select * into partner from public.sandbox_project_partners where id=project.partner_version_id;
 select * into profile from public.investor_profiles where user_id=new.user_id;
 select email into investor_email from auth.users where id=new.user_id;
 if submission.environment is distinct from 'sandbox' or submission.user_id is distinct from new.user_id or submission.amount_minor is distinct from new.principal_minor
 or reconciliation.submission_id is null or reconciliation.reference is distinct from submission.synthetic_reference or reconciliation.amount_minor is distinct from submission.amount_minor
 or project.id is null or partner.id is null or not partner.authorized_to_represent or nullif(trim(profile.address),'') is null or nullif(trim(profile.full_name),'') is null
 or nullif(trim(profile.mobile),'') is null or nullif(trim(investor_email),'') is null then raise exception 'Complete project, investor and reconciliation data required'; end if;
 new.started_at:=reconciliation.received_on::timestamp at time zone 'Asia/Kolkata';
 new.matures_at:=(reconciliation.received_on + 30)::timestamp at time zone 'Asia/Kolkata';
 return new;
end; $$;
create trigger prepare_sandbox_investment_snapshot before insert on public.investment_records for each row execute function public.prepare_sandbox_investment_snapshot();

create function public.store_sandbox_investment_snapshot() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if new.source_payment_submission_id is null then return new; end if;
 insert into public.sandbox_investment_snapshots(investment_id,user_id,project_terms_id,partner_version_id,snapshot)
 select new.id,new.user_id,t.id,b.id,jsonb_build_object(
 'investor',jsonb_build_object('full_name',p.full_name,'identity_type',p.identity_type,'masked_identity',p.masked_identity,'address',p.address,'mobile',p.mobile,'email',u.email),
 'project',jsonb_build_object('project_name',t.project_name,'project_description',t.project_description,'project_reference',t.project_reference,'project_location',t.project_location,'profit_share_basis_points',t.profit_share_basis_points,'capital_settlement_terms',t.capital_settlement_terms),
 'partner',jsonb_build_object('legal_name',b.legal_name,'entity_type',b.entity_type,'registered_address',b.registered_address,'representative_name',b.representative_name,'representative_designation',b.representative_designation,'beneficiary_name',b.beneficiary_name,'beneficiary_reference',b.beneficiary_reference,'authorized_to_represent',b.authorized_to_represent),
 'payment',jsonb_build_object('reference',r.reference,'amount_minor',r.amount_minor,'received_on',r.received_on),
 'agreement_date',(now() at time zone 'Asia/Kolkata')::date)
 from public.payment_submissions s join public.sandbox_payment_reconciliations r on r.submission_id=s.id
 join public.sandbox_project_terms t on t.id=s.project_terms_id join public.sandbox_project_partners b on b.id=t.partner_version_id
 join public.investor_profiles p on p.user_id=s.user_id join auth.users u on u.id=p.user_id
 where s.id=new.source_payment_submission_id;
 if not found then raise exception 'Could not store investment snapshot'; end if;
 return new;
end; $$;
create trigger store_sandbox_investment_snapshot after insert on public.investment_records for each row execute function public.store_sandbox_investment_snapshot();

create table public.sandbox_document_jobs (
 id uuid primary key default gen_random_uuid(), investment_id uuid not null references public.investment_records(id) on delete restrict,
 document_id uuid not null unique references public.investor_documents(id) on delete restrict,
 template_version text not null check(length(trim(template_version)) > 0),
 template_sha256 text not null check(template_sha256 ~ '^[a-f0-9]{64}$'),
 status text not null default 'pending' check(status in ('pending','processing','complete','failed')),
 attempts integer not null default 0 check(attempts >= 0), retry_after timestamptz, lease_until timestamptz, lease_token uuid, content_sha256 text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(investment_id,document_id)
);
alter table public.sandbox_document_jobs enable row level security;
revoke all on public.sandbox_document_jobs from public,anon,authenticated;
grant select on public.sandbox_document_jobs to authenticated;
create policy sandbox_document_jobs_admin_read on public.sandbox_document_jobs for select to authenticated using ((select public.is_investment_admin()));

-- BYPASSRLS does not provide SQL privileges. Restrict the server credential to
-- the fields needed by the onboarding API and document worker.
grant select(id,user_id,idempotency_key,screenshot_path,environment,project_terms_id) on public.payment_submissions to service_role;
grant select(id,user_id,investment_id,document_type,document_reference,storage_path,environment) on public.investor_documents to service_role;
grant select(id,user_id,principal_minor,source_payment_submission_id,started_at,matures_at) on public.investment_records to service_role;
grant select(investment_id,user_id,receipt_reference,amount_minor,payment_reference,payment_submission_id) on public.payment_receipts to service_role;
grant select(investment_id,user_id,snapshot) on public.sandbox_investment_snapshots to service_role;
grant select(document_id,status) on public.sandbox_document_jobs to service_role;

create function public.guard_sandbox_document_template() returns trigger
language plpgsql set search_path = '' as $$
begin
 if (new.template_version,new.template_sha256,new.document_id,new.investment_id) is distinct from (old.template_version,old.template_sha256,old.document_id,old.investment_id) then
   raise exception 'Document job template and association are immutable';
 end if;
 return new;
end; $$;
create trigger guard_sandbox_document_template before update on public.sandbox_document_jobs for each row execute function public.guard_sandbox_document_template();


create function public.queue_sandbox_document_job() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 if new.environment='sandbox' and new.investment_id is not null and new.document_type in ('agreement','payment_receipt')
    and exists(select 1 from public.sandbox_investment_snapshots where investment_id=new.investment_id) then
   insert into public.sandbox_document_jobs(investment_id,document_id,template_version,template_sha256)
   values(new.investment_id,new.id,case new.document_type when 'agreement' then 'agreement-v1' else 'receipt-v1' end,
     case new.document_type when 'agreement' then '3c8fbfcb89596c224a9e5e05d9db4e8f5563df586dead6a934920e7d785ce12e'
       else '8239985ab1a1719699acfa3230ddbab36cc39fb8b2527185a563a5f3017afa0d' end)
   on conflict(document_id) do nothing;
 end if;
 return new;
end; $$;
create trigger queue_sandbox_document_job after insert on public.investor_documents for each row execute function public.queue_sandbox_document_job();

-- Only a trusted server credential may lease or finalize work. The token makes
-- expired workers unable to finalize a job subsequently claimed by another worker.
create function public.claim_sandbox_document_job(p_document_id uuid)
returns public.sandbox_document_jobs language plpgsql security definer set search_path = '' as $$
declare job public.sandbox_document_jobs;
begin
 select * into job from public.sandbox_document_jobs where document_id=p_document_id for update;
 if not found then raise exception 'Document job not found'; end if;
 if job.status='complete' then return job; end if;
 if job.status='processing' and job.lease_until > now() then raise exception 'Document job is leased'; end if;
 if job.retry_after is not null and job.retry_after > now() then raise exception 'Document job is not ready for retry'; end if;
 update public.sandbox_document_jobs set status='processing', attempts=attempts+1, lease_until=now()+interval '5 minutes', lease_token=gen_random_uuid(), updated_at=now()
 where id=job.id returning * into job;
 return job;
end; $$;
revoke all on function public.claim_sandbox_document_job(uuid) from public,anon,authenticated;
grant execute on function public.claim_sandbox_document_job(uuid) to service_role;

create function public.finish_sandbox_document_job(p_document_id uuid,p_lease_token uuid,p_sha256 text,p_size bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare job public.sandbox_document_jobs; doc public.investor_documents;
begin
 select * into job from public.sandbox_document_jobs where document_id=p_document_id for update;
 if not found or job.status <> 'processing' or p_lease_token is null or job.lease_token is distinct from p_lease_token or job.lease_until is null or job.lease_until <= now() then raise exception 'Document lease is invalid'; end if;
 if p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' or p_size is null or p_size not between 1 and 15728640 then raise exception 'Invalid document metadata'; end if;
 select * into doc from public.investor_documents where id=p_document_id;
 if not exists(select 1 from storage.objects where bucket_id='investor-private' and name=doc.storage_path) then raise exception 'Stored document not found'; end if;
 update public.investor_documents set file_size_bytes=p_size where id=doc.id;
 update public.sandbox_document_jobs set status='complete', content_sha256=p_sha256,lease_token=null,lease_until=null,retry_after=null,updated_at=now() where id=job.id;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
 values(doc.created_by,'admin','generate_sandbox_document','investor_documents',doc.id,jsonb_build_object('template_version',job.template_version,'sha256',p_sha256,'environment','sandbox'));
end; $$;
revoke all on function public.finish_sandbox_document_job(uuid,uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.finish_sandbox_document_job(uuid,uuid,text,bigint) to service_role;

create function public.fail_sandbox_document_job(p_document_id uuid,p_lease_token uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
 update public.sandbox_document_jobs set status='failed',lease_token=null,lease_until=null,retry_after=now()+interval '1 minute',updated_at=now()
 where document_id=p_document_id and status='processing' and lease_token=p_lease_token and lease_until > now();
 if not found then raise exception 'Document lease is invalid'; end if;
end; $$;
revoke all on function public.fail_sandbox_document_job(uuid,uuid) from public,anon,authenticated;
grant execute on function public.fail_sandbox_document_job(uuid,uuid) to service_role;

grant select(project_terms_id) on public.payment_submissions to authenticated;

create function public.audit_sandbox_project_configuration() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
 values(new.created_by,'admin','create_sandbox_configuration',tg_table_name,new.id,jsonb_build_object('version',new.version,'environment','sandbox'));
 return new;
end; $$;
create trigger audit_sandbox_partner after insert on public.sandbox_project_partners for each row execute function public.audit_sandbox_project_configuration();
create trigger audit_sandbox_project after insert on public.sandbox_project_terms for each row execute function public.audit_sandbox_project_configuration();

create function public.create_sandbox_project_terms(p_partner jsonb,p_project jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare partner_id uuid; project_id uuid;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 insert into public.sandbox_project_partners(legal_name,entity_type,registered_address,representative_name,representative_designation,beneficiary_name,beneficiary_reference,authorized_to_represent,version,created_by)
 values(trim(p_partner->>'legal_name'),trim(p_partner->>'entity_type'),trim(p_partner->>'registered_address'),trim(p_partner->>'representative_name'),trim(p_partner->>'representative_designation'),trim(p_partner->>'beneficiary_name'),trim(p_partner->>'beneficiary_reference'),coalesce((p_partner->>'authorized_to_represent')::boolean,false),(p_partner->>'version')::integer,auth.uid()) returning id into partner_id;
 insert into public.sandbox_project_terms(project_reference,version,project_name,project_description,project_location,profit_share_basis_points,capital_settlement_terms,partner_version_id,created_by)
 values(trim(p_project->>'project_reference'),(p_project->>'version')::integer,trim(p_project->>'project_name'),trim(p_project->>'project_description'),trim(p_project->>'project_location'),(p_project->>'profit_share_basis_points')::integer,trim(p_project->>'capital_settlement_terms'),partner_id,auth.uid()) returning id into project_id;
 return project_id;
end; $$;
revoke all on function public.create_sandbox_project_terms(jsonb,jsonb) from public,anon;
grant execute on function public.create_sandbox_project_terms(jsonb,jsonb) to authenticated;

create function public.set_sandbox_receipt_date() returns trigger
language plpgsql security definer set search_path = '' as $$
declare reconciliation public.sandbox_payment_reconciliations;
begin
 select * into reconciliation from public.sandbox_payment_reconciliations where submission_id=new.payment_submission_id;
 if new.environment='sandbox' and reconciliation.submission_id is not null then
   new.payment_date:=reconciliation.received_on::timestamp at time zone 'Asia/Kolkata';
 end if;
 return new;
end; $$;
create trigger set_sandbox_receipt_date before insert on public.payment_receipts for each row execute function public.set_sandbox_receipt_date();

-- Preserve full unique investment reference; four-digit suffixes collide after 9999 cycles.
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
    values('FVG-AGR-'||investment.investment_reference,submission.user_id,investment.id,'agreement',submission.user_id::text||'/documents/'||investment.investment_reference||'-agreement-v1.pdf','application/pdf',1,'sample',auth.uid()) returning id into agreement_document_id;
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



