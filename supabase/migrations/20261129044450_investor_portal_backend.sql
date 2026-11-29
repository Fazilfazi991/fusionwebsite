create extension if not exists pgcrypto;
create sequence if not exists public.investment_reference_seq start 1;
create sequence if not exists public.receipt_reference_seq start 1;

create or replace function public.is_investment_admin() returns boolean
language sql stable set search_path = '' as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'investment_role') = 'admin', false)
$$;

create table public.investor_profiles (
  user_id uuid primary key references auth.users(id) on delete restrict,
  investor_reference text not null unique,
  full_name text not null,
  mobile text,
  account_status text not null default 'active' check (account_status in ('active','suspended')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.investor_accounts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null unique references public.investor_profiles(user_id) on delete restrict,
  environment text not null default 'sandbox' check (environment = 'sandbox'), created_at timestamptz not null default now()
);
create table public.investment_terms (
  id uuid primary key default gen_random_uuid(), version text not null unique, environment text not null default 'sandbox' check (environment = 'sandbox'),
  cycle_days integer not null check (cycle_days = 30), monthly_return_basis_points integer not null check (monthly_return_basis_points = 2000),
  interest_method text not null default 'simple' check (interest_method = 'simple'), compounding_enabled boolean not null default false check (compounding_enabled = false),
  created_by uuid references auth.users(id), created_at timestamptz not null default now()
);
insert into public.investment_terms(version,cycle_days,monthly_return_basis_points) values ('sandbox-v1',30,2000) on conflict (version) do nothing;
create table public.ledger_accounts (
 id uuid primary key default gen_random_uuid(), user_id uuid references public.investor_profiles(user_id) on delete restrict,
 account_type text not null check (account_type in ('locked_principal','withdrawable','sandbox_clearing')),
 environment text not null default 'sandbox' check (environment = 'sandbox'), created_at timestamptz not null default now(),
 check ((account_type = 'sandbox_clearing' and user_id is null) or (account_type <> 'sandbox_clearing' and user_id is not null))
);
create unique index ledger_accounts_per_investor_type_idx on public.ledger_accounts(user_id,account_type,environment) where user_id is not null;
create unique index ledger_accounts_clearing_idx on public.ledger_accounts(account_type,environment) where user_id is null;
create table public.ledger_transactions (
 id uuid primary key default gen_random_uuid(), transaction_type text not null check (transaction_type in ('sandbox_payment_verified','sandbox_withdrawal_settlement','sandbox_reinvestment','reversal','adjustment')),
 idempotency_key text not null unique, actor_id uuid references auth.users(id), environment text not null default 'sandbox' check (environment = 'sandbox'), created_at timestamptz not null default now()
);
create table public.ledger_entries (
 id uuid primary key default gen_random_uuid(), transaction_id uuid not null references public.ledger_transactions(id) on delete restrict,
 account_id uuid not null references public.ledger_accounts(id) on delete restrict, amount_minor bigint not null check (amount_minor <> 0), created_at timestamptz not null default now()
);
create table public.investment_records (
 id uuid primary key default gen_random_uuid(), investment_reference text not null unique default ('FVG-INV-' || lpad(nextval('public.investment_reference_seq')::text,4,'0')),
 user_id uuid not null references public.investor_profiles(user_id) on delete restrict, principal_minor bigint not null check (principal_minor > 0),
 terms_id uuid not null references public.investment_terms(id) on delete restrict, started_at timestamptz not null, matures_at timestamptz not null,
 status text not null default 'active' check (status in ('active','matured','settlement_pending','settled','cancelled')),
 source_payment_submission_id uuid unique, environment text not null default 'sandbox' check (environment = 'sandbox'), created_by uuid references auth.users(id), created_at timestamptz not null default now(), check (matures_at > started_at)
);
create table public.payment_submissions (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.investor_profiles(user_id) on delete restrict,
 amount_minor bigint not null check (amount_minor between 100000 and 100000000000), synthetic_reference text not null unique check (synthetic_reference ~ '^DEMO-[A-Z0-9-]{4,48}$'),
 idempotency_key uuid not null, screenshot_path text, status text not null default 'submitted' check (status in ('submitted','under_review','verified','rejected','requires_clarification')),
 admin_notes text, reviewed_by uuid references auth.users(id), reviewed_at timestamptz, investment_id uuid, receipt_id uuid,
 environment text not null default 'sandbox' check (environment = 'sandbox'), created_at timestamptz not null default now(), unique(user_id,idempotency_key)
);
alter table public.investment_records add constraint investment_source_payment_fk foreign key(source_payment_submission_id) references public.payment_submissions(id) on delete restrict;
alter table public.payment_submissions add constraint payment_investment_fk foreign key(investment_id) references public.investment_records(id) on delete restrict;
create table public.withdrawal_requests (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.investor_profiles(user_id) on delete restrict, amount_minor bigint not null check(amount_minor > 0),
 idempotency_key uuid not null, status text not null default 'requested' check(status in ('requested','under_review','approved','processing','completed','rejected','cancelled')),
 admin_notes text, reviewed_by uuid references auth.users(id), reviewed_at timestamptz, environment text not null default 'sandbox' check(environment = 'sandbox'),
 created_at timestamptz not null default now(), unique(user_id,idempotency_key)
);
create table public.settlement_records (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.investor_profiles(user_id) on delete restrict,
 withdrawal_request_id uuid unique references public.withdrawal_requests(id) on delete restrict, investment_id uuid references public.investment_records(id) on delete restrict,
 amount_minor bigint not null check(amount_minor > 0), environment text not null default 'sandbox' check(environment = 'sandbox'), created_by uuid references auth.users(id), created_at timestamptz not null default now()
);
create table public.investor_documents (
 id uuid primary key default gen_random_uuid(), document_reference text not null unique, user_id uuid not null references public.investor_profiles(user_id) on delete restrict,
 investment_id uuid references public.investment_records(id) on delete restrict, payment_submission_id uuid references public.payment_submissions(id) on delete restrict,
 settlement_id uuid references public.settlement_records(id) on delete restrict,
 document_type text not null check(document_type in ('agreement','signed_agreement','payment_receipt','investment_statement','settlement_statement','withdrawal_receipt','reinvestment_agreement','payment_screenshot')),
 storage_path text not null, mime_type text not null check(mime_type in ('application/pdf','image/jpeg','image/png','image/webp')),
 file_size_bytes bigint not null check(file_size_bytes between 1 and 15728640), version integer not null default 1 check(version > 0),
 status text not null default 'sample' check(status in ('sample','pending_review','verified','replaced')), environment text not null default 'sandbox' check(environment = 'sandbox'),
 created_by uuid references auth.users(id), created_at timestamptz not null default now()
);
create unique index investor_document_version_per_parent_idx on public.investor_documents(coalesce(investment_id,payment_submission_id,settlement_id,user_id),document_type,version);
create table public.agreement_templates (
 id uuid primary key default gen_random_uuid(), template_name text not null, version integer not null check(version > 0), storage_path text not null,
 approved_for_production boolean not null default false check(approved_for_production = false), created_by uuid references auth.users(id), created_at timestamptz not null default now(), unique(template_name,version)
);
create table public.agreement_acceptances (
 id uuid primary key default gen_random_uuid(), document_id uuid not null references public.investor_documents(id) on delete restrict,
 user_id uuid not null references public.investor_profiles(user_id) on delete restrict, accepted_at timestamptz not null default now(), unique(document_id,user_id)
);
create table public.payment_receipts (
 id uuid primary key default gen_random_uuid(), receipt_reference text not null unique default ('FVG-RCP-' || lpad(nextval('public.receipt_reference_seq')::text,6,'0')),
 user_id uuid not null references public.investor_profiles(user_id) on delete restrict, payment_submission_id uuid not null unique references public.payment_submissions(id) on delete restrict,
 investment_id uuid not null references public.investment_records(id) on delete restrict, amount_minor bigint not null check(amount_minor > 0), payment_reference text not null,
 payment_date timestamptz not null, verified_at timestamptz not null, document_id uuid references public.investor_documents(id) on delete restrict,
 environment text not null default 'sandbox' check(environment = 'sandbox'), created_at timestamptz not null default now()
);
alter table public.payment_submissions add constraint payment_receipt_fk foreign key(receipt_id) references public.payment_receipts(id) on delete restrict;
create table public.notifications (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references public.investor_profiles(user_id) on delete restrict, notification_type text not null,
 title text not null, message text not null, read_at timestamptz, created_at timestamptz not null default now()
);
create table public.application_settings (
 setting_key text primary key, setting_value jsonb not null, environment text not null default 'sandbox' check(environment = 'sandbox'), updated_by uuid references auth.users(id), updated_at timestamptz not null default now()
);
create table public.admin_audit_logs (
 id uuid primary key default gen_random_uuid(), actor_id uuid not null references auth.users(id), actor_role text not null, action text not null,
 affected_table text not null, affected_record_id uuid, previous_state jsonb, new_state jsonb, request_reference uuid not null default gen_random_uuid(), created_at timestamptz not null default now()
);

create index investment_records_user_created_idx on public.investment_records(user_id,created_at desc);
create index investment_records_maturity_idx on public.investment_records(matures_at) where status = 'active';
create index payment_review_queue_idx on public.payment_submissions(status,created_at) where status in ('submitted','under_review');
create index withdrawal_review_queue_idx on public.withdrawal_requests(status,created_at) where status in ('requested','under_review');
create index ledger_entries_account_created_idx on public.ledger_entries(account_id,created_at);
create index investor_documents_user_created_idx on public.investor_documents(user_id,created_at desc);
create index admin_audit_logs_created_idx on public.admin_audit_logs(created_at desc);

alter table public.investor_profiles enable row level security;
alter table public.investor_accounts enable row level security;
alter table public.investment_terms enable row level security;
alter table public.investment_records enable row level security;
alter table public.payment_submissions enable row level security;
alter table public.ledger_accounts enable row level security;
alter table public.ledger_transactions enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.withdrawal_requests enable row level security;
alter table public.settlement_records enable row level security;
alter table public.investor_documents enable row level security;
alter table public.agreement_templates enable row level security;
alter table public.agreement_acceptances enable row level security;
alter table public.payment_receipts enable row level security;
alter table public.notifications enable row level security;
alter table public.application_settings enable row level security;
alter table public.admin_audit_logs enable row level security;

create policy investor_profiles_read_self on public.investor_profiles for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy investor_profiles_admin_all on public.investor_profiles for all to authenticated using ((select public.is_investment_admin())) with check ((select public.is_investment_admin()));
create policy investor_accounts_read_self on public.investor_accounts for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy investor_accounts_admin_all on public.investor_accounts for all to authenticated using ((select public.is_investment_admin())) with check ((select public.is_investment_admin()));
create policy investment_terms_read on public.investment_terms for select to authenticated using (environment = 'sandbox');
create policy investment_records_read_self on public.investment_records for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy payment_submissions_read_self on public.payment_submissions for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy payment_submissions_admin_all on public.payment_submissions for all to authenticated using ((select public.is_investment_admin())) with check ((select public.is_investment_admin()));
create policy ledger_accounts_read_self on public.ledger_accounts for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy ledger_entries_read_self on public.ledger_entries for select to authenticated using (exists(select 1 from public.ledger_accounts la where la.id = account_id and (la.user_id = (select auth.uid()) or (select public.is_investment_admin()))));
create policy ledger_transactions_read_self on public.ledger_transactions for select to authenticated using (exists(select 1 from public.ledger_entries le join public.ledger_accounts la on la.id = le.account_id where le.transaction_id = ledger_transactions.id and (la.user_id = (select auth.uid()) or (select public.is_investment_admin()))));
create policy withdrawals_read_self on public.withdrawal_requests for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy withdrawals_admin_all on public.withdrawal_requests for all to authenticated using ((select public.is_investment_admin())) with check ((select public.is_investment_admin()));
create policy settlements_read_self on public.settlement_records for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy investor_documents_read_self on public.investor_documents for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy agreement_templates_admin_read on public.agreement_templates for select to authenticated using ((select public.is_investment_admin()));
create policy acceptances_read_self on public.agreement_acceptances for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy accept_own_sample_agreement on public.agreement_acceptances for insert to authenticated with check ((select auth.uid()) = user_id and exists(select 1 from public.investor_documents d where d.id = document_id and d.user_id = (select auth.uid()) and d.document_type = 'agreement' and d.status = 'sample'));
create policy receipts_read_self on public.payment_receipts for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy notifications_read_self on public.notifications for select to authenticated using ((select auth.uid()) = user_id or (select public.is_investment_admin()));
create policy notifications_update_self on public.notifications for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy application_settings_admin_all on public.application_settings for all to authenticated using ((select public.is_investment_admin())) with check ((select public.is_investment_admin()));
create policy audit_logs_admin_read on public.admin_audit_logs for select to authenticated using ((select public.is_investment_admin()));

revoke all on public.ledger_accounts,public.ledger_transactions,public.ledger_entries,public.payment_receipts,public.admin_audit_logs from anon,authenticated;
grant select on public.ledger_accounts,public.ledger_transactions,public.ledger_entries,public.payment_receipts,public.admin_audit_logs to authenticated;
grant select on public.investor_profiles,public.investor_accounts,public.investment_terms,public.investment_records,public.payment_submissions,public.withdrawal_requests,public.settlement_records,public.investor_documents,public.agreement_templates,public.agreement_acceptances,public.notifications,public.application_settings to authenticated;
revoke insert,update,delete on public.investment_records,public.ledger_accounts,public.ledger_transactions,public.ledger_entries,public.payment_receipts,public.investor_documents,public.admin_audit_logs from anon,authenticated;
grant update(read_at) on public.notifications to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('investor-private','investor-private',false,15728640,array['application/pdf','image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=15728640,allowed_mime_types=excluded.allowed_mime_types;
create policy investor_storage_read_self on storage.objects for select to authenticated using(bucket_id='investor-private' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy investor_storage_read_admin on storage.objects for select to authenticated using(bucket_id='investor-private' and (select public.is_investment_admin()));
create policy investor_storage_upload_screenshots on storage.objects for insert to authenticated with check(bucket_id='investor-private' and (storage.foldername(name))[1]=(select auth.uid())::text and (storage.foldername(name))[2]='submissions' and exists(select 1 from public.investor_profiles p where p.user_id=(select auth.uid()) and p.account_status='active'));
create policy investor_storage_upload_admin on storage.objects for insert to authenticated with check(bucket_id='investor-private' and (select public.is_investment_admin()));
create policy investor_storage_delete_own_submission on storage.objects for delete to authenticated using(bucket_id='investor-private' and (storage.foldername(name))[1]=(select auth.uid())::text and (storage.foldername(name))[2]='submissions');


create policy payment_submissions_insert_self on public.payment_submissions for insert to authenticated
  with check ((select auth.uid()) = user_id and status = 'submitted' and reviewed_by is null and reviewed_at is null and investment_id is null and receipt_id is null and admin_notes is null and (screenshot_path is null or ((storage.foldername(screenshot_path))[1]=(select auth.uid())::text and (storage.foldername(screenshot_path))[2]='submissions')) and exists(select 1 from public.investor_profiles p where p.user_id=(select auth.uid()) and p.account_status='active'));
create policy investment_records_admin_insert on public.investment_records for insert to authenticated with check ((select public.is_investment_admin()));
create policy ledger_accounts_admin_insert on public.ledger_accounts for insert to authenticated with check ((select public.is_investment_admin()));
create policy ledger_transactions_admin_insert on public.ledger_transactions for insert to authenticated with check ((select public.is_investment_admin()));
create policy ledger_entries_admin_insert on public.ledger_entries for insert to authenticated with check ((select public.is_investment_admin()));
create policy payment_receipts_admin_insert on public.payment_receipts for insert to authenticated with check ((select public.is_investment_admin()));
create policy audit_logs_admin_insert on public.admin_audit_logs for insert to authenticated with check ((select public.is_investment_admin()) and actor_id = (select auth.uid()));
grant insert on public.payment_submissions to authenticated;
revoke update,delete on public.payment_submissions from anon,authenticated;
revoke update on public.notifications from anon,authenticated;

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
  before_state:=to_jsonb(submission);
  select * into terms from public.investment_terms where version='sandbox-v1';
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
  insert into public.ledger_accounts(user_id,account_type) values(submission.user_id,'locked_principal') on conflict do nothing;
  select id into locked_account from public.ledger_accounts where user_id=submission.user_id and account_type='locked_principal';
  insert into public.ledger_accounts(account_type) values('sandbox_clearing') on conflict do nothing;
  select id into clearing_account from public.ledger_accounts where user_id is null and account_type='sandbox_clearing';
  insert into public.ledger_transactions(transaction_type,idempotency_key,actor_id) values('sandbox_payment_verified','verified-payment:'||submission.id::text,auth.uid()) returning id into ledger_transaction;
  insert into public.ledger_entries(transaction_id,account_id,amount_minor) values(ledger_transaction,locked_account,submission.amount_minor),(ledger_transaction,clearing_account,-submission.amount_minor);
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state)
    values(auth.uid(),'admin','verify_sandbox_payment','payment_submissions',submission.id,before_state,jsonb_build_object('status','verified','investment_reference',investment.investment_reference,'receipt_reference',receipt.receipt_reference));
  return query select investment.id,investment.investment_reference,receipt.id,receipt.receipt_reference;
end;
$$;
grant execute on function public.verify_sandbox_payment(uuid,text) to authenticated;
revoke all on function public.is_investment_admin() from public,anon;
grant execute on function public.is_investment_admin() to authenticated;


alter table public.investment_records add column idempotency_key uuid;
create unique index investment_reinvestment_idempotency_idx on public.investment_records(user_id,idempotency_key) where idempotency_key is not null;
create unique index settlement_once_per_investment_idx on public.settlement_records(investment_id) where investment_id is not null;
create policy settlement_admin_insert on public.settlement_records for insert to authenticated with check ((select public.is_investment_admin()));
create policy investment_records_admin_update on public.investment_records for update to authenticated using ((select public.is_investment_admin())) with check ((select public.is_investment_admin()));
grant update(status) on public.investment_records to authenticated;
revoke update,delete on public.payment_submissions from anon,authenticated;
grant select,insert on public.payment_submissions to authenticated;
revoke update,delete on public.withdrawal_requests from anon,authenticated;
grant select on public.withdrawal_requests to authenticated;

create or replace function public.request_sandbox_withdrawal(p_amount_minor bigint,p_idempotency_key uuid)
returns public.withdrawal_requests language plpgsql security definer set search_path = '' as $$
declare account_id uuid; available_minor bigint; reserved_minor bigint; result public.withdrawal_requests;
begin
 if auth.uid() is null or not exists(select 1 from public.investor_profiles p where p.user_id=auth.uid() and p.account_status='active') then raise exception 'Active investor authentication required'; end if;
 if p_amount_minor <= 0 then raise exception 'Amount must be positive'; end if;
 select * into result from public.withdrawal_requests where user_id=auth.uid() and idempotency_key=p_idempotency_key;
 if found then return result; end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
 select * into result from public.withdrawal_requests where user_id=auth.uid() and idempotency_key=p_idempotency_key;
 if found then return result; end if;
 insert into public.ledger_accounts(user_id,account_type) values(auth.uid(),'withdrawable') on conflict do nothing;
 select id into account_id from public.ledger_accounts where user_id=auth.uid() and account_type='withdrawable' for update;
 select coalesce(sum(le.amount_minor),0) into available_minor from public.ledger_entries le where le.account_id=account_id;
 select coalesce(sum(w.amount_minor),0) into reserved_minor from public.withdrawal_requests w where w.user_id=auth.uid() and w.status in ('requested','under_review','approved','processing');
 if p_amount_minor > available_minor-reserved_minor then raise exception 'Insufficient confirmed simulated balance'; end if;
 insert into public.withdrawal_requests(user_id,amount_minor,idempotency_key) values(auth.uid(),p_amount_minor,p_idempotency_key)
 on conflict(user_id,idempotency_key) do update set idempotency_key=excluded.idempotency_key returning * into result;
 return result;
end; $$;

create or replace function public.request_sandbox_reinvestment(p_amount_minor bigint,p_idempotency_key uuid)
returns public.investment_records language plpgsql security definer set search_path = '' as $$
declare account_id uuid; available_minor bigint; reserved_minor bigint; terms public.investment_terms; result public.investment_records; transaction_id uuid; clearing_id uuid;
begin
 if auth.uid() is null or not exists(select 1 from public.investor_profiles p where p.user_id=auth.uid() and p.account_status='active') then raise exception 'Active investor authentication required'; end if;
 if p_amount_minor < 100000 then raise exception 'Minimum simulated reinvestment is ₹1,000'; end if;
 select * into result from public.investment_records where user_id=auth.uid() and idempotency_key=p_idempotency_key;
 if found then return result; end if;
 perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
 select * into result from public.investment_records where user_id=auth.uid() and idempotency_key=p_idempotency_key;
 if found then return result; end if;
 select id into account_id from public.ledger_accounts where user_id=auth.uid() and account_type='withdrawable' for update;
 if account_id is null then raise exception 'No confirmed settled simulated funds are available'; end if;
 select coalesce(sum(le.amount_minor),0) into available_minor from public.ledger_entries le where le.account_id=account_id;
 select coalesce(sum(w.amount_minor),0) into reserved_minor from public.withdrawal_requests w where w.user_id=auth.uid() and w.status in ('requested','under_review','approved','processing');
 if p_amount_minor > available_minor-reserved_minor then raise exception 'Insufficient settled simulated balance'; end if;
 select * into terms from public.investment_terms where version='sandbox-v1';
 insert into public.investment_records(user_id,principal_minor,terms_id,started_at,matures_at,created_by,idempotency_key)
 values(auth.uid(),p_amount_minor,terms.id,now(),now()+make_interval(days=>terms.cycle_days),auth.uid(),p_idempotency_key) returning * into result;
 insert into public.ledger_accounts(user_id,account_type) values(auth.uid(),'locked_principal') on conflict do nothing;
 select id into clearing_id from public.ledger_accounts where user_id is null and account_type='sandbox_clearing';
 insert into public.ledger_transactions(transaction_type,idempotency_key,actor_id) values('sandbox_reinvestment','reinvestment:'||p_idempotency_key::text,auth.uid()) on conflict(idempotency_key) do nothing returning id into transaction_id;
 if transaction_id is null then raise exception 'This reinvestment request was already processed'; end if;
 insert into public.ledger_entries(transaction_id,account_id,amount_minor) values(transaction_id,account_id,-p_amount_minor),(transaction_id,clearing_id,p_amount_minor);
 return result;
end; $$;

create or replace function public.settle_matured_sandbox_investment(p_investment_id uuid)
returns public.settlement_records language plpgsql security definer set search_path = '' as $$
declare investment public.investment_records; terms public.investment_terms; wallet_id uuid; clearing_id uuid; transaction_id uuid; result public.settlement_records; settled_minor bigint;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 select * into investment from public.investment_records where id=p_investment_id for update;
 if not found then raise exception 'Investment record not found'; end if;
 select * into result from public.settlement_records where investment_id=investment.id;
 if found then return result; end if;
 if investment.status not in ('active','matured') or now() < investment.matures_at then raise exception 'Investment has not reached maturity'; end if;
 select * into terms from public.investment_terms where id=investment.terms_id;
 settled_minor:=investment.principal_minor+(investment.principal_minor*terms.monthly_return_basis_points/10000);
 insert into public.ledger_accounts(user_id,account_type) values(investment.user_id,'withdrawable') on conflict do nothing;
 select id into wallet_id from public.ledger_accounts where user_id=investment.user_id and account_type='withdrawable' for update;
 insert into public.ledger_accounts(account_type) values('sandbox_clearing') on conflict do nothing;
 select id into clearing_id from public.ledger_accounts where user_id is null and account_type='sandbox_clearing';
 insert into public.ledger_transactions(transaction_type,idempotency_key,actor_id) values('sandbox_withdrawal_settlement','maturity:'||investment.id::text,auth.uid()) returning id into transaction_id;
 insert into public.ledger_entries(transaction_id,account_id,amount_minor) values(transaction_id,wallet_id,settled_minor),(transaction_id,clearing_id,-settled_minor);
 insert into public.settlement_records(user_id,investment_id,amount_minor,created_by) values(investment.user_id,investment.id,settled_minor,auth.uid()) returning * into result;
 insert into public.investor_documents(document_reference,user_id,investment_id,settlement_id,document_type,storage_path,mime_type,file_size_bytes,status,created_by)
   values('FVG-SET-'||right(replace(result.id::text,'-',''),8),investment.user_id,investment.id,result.id,'settlement_statement',investment.user_id::text||'/documents/'||result.id::text||'.pdf','application/pdf',1,'verified',auth.uid());
 update public.investment_records set status='settled' where id=investment.id;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state)
 values(auth.uid(),'admin','settle_matured_sandbox_investment','investment_records',investment.id,to_jsonb(investment),jsonb_build_object('status','settled','settlement_id',result.id,'amount_minor',settled_minor));
 return result;
end; $$;

create or replace function public.complete_sandbox_withdrawal(p_request_id uuid,p_admin_notes text default null)
returns public.withdrawal_requests language plpgsql security definer set search_path = '' as $$
declare request_row public.withdrawal_requests; settlement_row public.settlement_records; account_id uuid; clearing_id uuid; available_minor bigint; other_reserved bigint; transaction_id uuid; before_state jsonb;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 select * into request_row from public.withdrawal_requests where id=p_request_id for update;
 if not found then raise exception 'Withdrawal request not found'; end if;
 if request_row.status='completed' then return request_row; end if;
 if request_row.status not in ('approved','processing') then raise exception 'Request must be approved before settlement'; end if;
 perform pg_advisory_xact_lock(hashtextextended(request_row.user_id::text,0));
 select id into account_id from public.ledger_accounts where user_id=request_row.user_id and account_type='withdrawable' for update;
 select coalesce(sum(le.amount_minor),0) into available_minor from public.ledger_entries le where le.account_id=account_id;
 select coalesce(sum(w.amount_minor),0) into other_reserved from public.withdrawal_requests w where w.user_id=request_row.user_id and w.id<>request_row.id and w.status in ('requested','under_review','approved','processing');
 if request_row.amount_minor > available_minor-other_reserved then raise exception 'Confirmed simulated balance is insufficient'; end if;
 before_state:=to_jsonb(request_row);
 select id into clearing_id from public.ledger_accounts where user_id is null and account_type='sandbox_clearing';
 insert into public.ledger_transactions(transaction_type,idempotency_key,actor_id) values('sandbox_withdrawal_settlement','withdrawal:'||request_row.id::text,auth.uid()) on conflict(idempotency_key) do nothing returning id into transaction_id;
 if transaction_id is null then raise exception 'Withdrawal has already been settled'; end if;
 insert into public.ledger_entries(transaction_id,account_id,amount_minor) values(transaction_id,account_id,-request_row.amount_minor),(transaction_id,clearing_id,request_row.amount_minor);
 insert into public.settlement_records(user_id,withdrawal_request_id,amount_minor,created_by) values(request_row.user_id,request_row.id,request_row.amount_minor,auth.uid()) returning * into settlement_row;
 insert into public.investor_documents(document_reference,user_id,settlement_id,document_type,storage_path,mime_type,file_size_bytes,status,created_by)
   values('FVG-WDR-'||right(replace(settlement_row.id::text,'-',''),8),request_row.user_id,settlement_row.id,'withdrawal_receipt',request_row.user_id::text||'/documents/'||settlement_row.id::text||'.pdf','application/pdf',1,'verified',auth.uid());
 update public.withdrawal_requests set status='completed',admin_notes=p_admin_notes,reviewed_by=auth.uid(),reviewed_at=now() where id=request_row.id returning * into request_row;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state)
 values(auth.uid(),'admin','complete_sandbox_withdrawal','withdrawal_requests',request_row.id,before_state,to_jsonb(request_row));
 return request_row;
end; $$;

revoke all on function public.request_sandbox_withdrawal(bigint,uuid) from public,anon;
revoke all on function public.request_sandbox_reinvestment(bigint,uuid) from public,anon;
revoke all on function public.settle_matured_sandbox_investment(uuid) from public,anon;
revoke all on function public.complete_sandbox_withdrawal(uuid,text) from public,anon;
grant execute on function public.request_sandbox_withdrawal(bigint,uuid) to authenticated;
grant execute on function public.request_sandbox_reinvestment(bigint,uuid) to authenticated;
grant execute on function public.settle_matured_sandbox_investment(uuid) to authenticated;
grant execute on function public.complete_sandbox_withdrawal(uuid,text) to authenticated;


create or replace function public.reject_sandbox_payment(p_submission_id uuid,p_admin_notes text)
returns public.payment_submissions language plpgsql security definer set search_path = '' as $$
declare item public.payment_submissions; before_state jsonb;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 if nullif(trim(p_admin_notes),'') is null then raise exception 'A review note is required'; end if;
 select * into item from public.payment_submissions where id=p_submission_id for update;
 if not found then raise exception 'Submission not found'; end if;
 if item.status not in ('submitted','under_review','requires_clarification') then raise exception 'Submission cannot be rejected from this status'; end if;
 before_state:=to_jsonb(item);
 update public.payment_submissions set status='rejected',admin_notes=left(p_admin_notes,1000),reviewed_by=auth.uid(),reviewed_at=now() where id=item.id returning * into item;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state) values(auth.uid(),'admin','reject_sandbox_payment','payment_submissions',item.id,before_state,to_jsonb(item));
 return item;
end; $$;
create or replace function public.review_sandbox_withdrawal(p_request_id uuid,p_status text,p_admin_notes text default null)
returns public.withdrawal_requests language plpgsql security definer set search_path = '' as $$
declare item public.withdrawal_requests; before_state jsonb;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 if p_status not in ('approved','rejected','under_review') then raise exception 'Invalid review status'; end if;
 select * into item from public.withdrawal_requests where id=p_request_id for update;
 if not found then raise exception 'Withdrawal request not found'; end if;
 if item.status not in ('requested','under_review') then raise exception 'Request cannot be reviewed from this status'; end if;
 before_state:=to_jsonb(item);
 update public.withdrawal_requests set status=p_status,admin_notes=left(p_admin_notes,1000),reviewed_by=auth.uid(),reviewed_at=now() where id=item.id returning * into item;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state) values(auth.uid(),'admin','review_sandbox_withdrawal','withdrawal_requests',item.id,before_state,to_jsonb(item));
 return item;
end; $$;
revoke all on function public.reject_sandbox_payment(uuid,text) from public,anon;
revoke all on function public.review_sandbox_withdrawal(uuid,text,text) from public,anon;
grant execute on function public.reject_sandbox_payment(uuid,text) to authenticated;
grant execute on function public.review_sandbox_withdrawal(uuid,text,text) to authenticated;


create or replace function public.record_investor_document_access(p_document_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select user_id into owner_id from public.investor_documents where id=p_document_id;
 if owner_id is null or (owner_id<>auth.uid() and not (select public.is_investment_admin())) then raise exception 'Document access denied'; end if;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
 values(auth.uid(),case when (select public.is_investment_admin()) then 'admin' else 'investor' end,'download_investor_document','investor_documents',p_document_id,jsonb_build_object('user_id',owner_id));
end; $$;
revoke all on function public.record_investor_document_access(uuid) from public,anon;
grant execute on function public.record_investor_document_access(uuid) to authenticated;

create or replace function public.record_submission_file_access(p_submission_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare owner_id uuid;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 select user_id into owner_id from public.payment_submissions where id=p_submission_id;
 if owner_id is null then raise exception 'Submission not found'; end if;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
 values(auth.uid(),'admin','view_sandbox_payment_upload','payment_submissions',p_submission_id,jsonb_build_object('user_id',owner_id));
end; $$;
revoke all on function public.record_submission_file_access(uuid) from public,anon;
grant execute on function public.record_submission_file_access(uuid) to authenticated;

create or replace function public.set_investor_account_status(p_user_id uuid,p_status text)
returns public.investor_profiles language plpgsql security definer set search_path = '' as $$
declare profile public.investor_profiles; before_state jsonb;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 if p_status not in ('active','suspended') then raise exception 'Invalid account status'; end if;
 select * into profile from public.investor_profiles where user_id=p_user_id for update;
 if not found then raise exception 'Investor account not found'; end if;
 before_state:=to_jsonb(profile);
 update public.investor_profiles set account_status=p_status,updated_at=now() where user_id=p_user_id returning * into profile;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state)
 values(auth.uid(),'admin','set_investor_account_status','investor_profiles',p_user_id,before_state,to_jsonb(profile));
 return profile;
end; $$;
revoke all on function public.set_investor_account_status(uuid,text) from public,anon;
grant execute on function public.set_investor_account_status(uuid,text) to authenticated;
revoke update,delete on public.investor_profiles from anon,authenticated;
grant select on public.investor_profiles to authenticated;

create or replace function public.get_sandbox_available_balance()
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare wallet_id uuid; ledger_balance bigint; reservations bigint;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 if (select public.is_investment_admin()) then return 0; end if;
 if not exists(select 1 from public.investor_profiles p where p.user_id=auth.uid() and p.account_status='active') then raise exception 'Active investor authentication required'; end if;
 select id into wallet_id from public.ledger_accounts where user_id=auth.uid() and account_type='withdrawable';
 if wallet_id is null then return 0; end if;
 select coalesce(sum(amount_minor),0) into ledger_balance from public.ledger_entries where account_id=wallet_id;
 select coalesce(sum(amount_minor),0) into reservations from public.withdrawal_requests where user_id=auth.uid() and status in ('requested','under_review','approved','processing');
 return ledger_balance-reservations;
end; $$;
revoke all on function public.get_sandbox_available_balance() from public,anon;
grant execute on function public.get_sandbox_available_balance() to authenticated;
