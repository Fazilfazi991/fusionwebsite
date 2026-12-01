-- Actual offline records must not be rendered through the supplied sample
-- templates. Track issuance explicitly so investors see the real state rather
-- than an empty library, and so an administrator can safely retry after an
-- approved template is available.
create table public.offline_actual_document_issuance (
  submission_id uuid not null references public.offline_historical_submissions(id) on delete restrict,
  investor_id uuid not null references auth.users(id) on delete restrict,
  document_type text not null check (document_type in ('agreement','receipt')),
  status text not null default 'pending_issuance' check (status in ('pending_issuance','generating','available','generation_failed')),
  document_id uuid references public.offline_investor_documents(id) on delete restrict,
  last_error text check (last_error is null or length(last_error) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (submission_id, document_type),
  unique (document_id)
);
alter table public.offline_actual_document_issuance enable row level security;
revoke all on public.offline_actual_document_issuance from public, anon, authenticated, service_role;
grant select(submission_id,investor_id,document_type,status,document_id,created_at,updated_at) on public.offline_actual_document_issuance to authenticated;
create policy offline_actual_document_issuance_read on public.offline_actual_document_issuance for select to authenticated using (
  (select public.is_investment_admin()) or (investor_id=(select auth.uid()) and (select public.is_active_verified_offline_investor()))
);

create function public.queue_actual_offline_document_issuance() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status='approved' and new.investment_id is not null
    and not exists (select 1 from public.offline_synthetic_approvals s where s.submission_id=new.id) then
    insert into public.offline_actual_document_issuance(submission_id,investor_id,document_type)
      values(new.id,new.user_id,'agreement'),(new.id,new.user_id,'receipt')
      on conflict(submission_id,document_type) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.queue_actual_offline_document_issuance() from public,anon,authenticated,service_role;
create trigger queue_actual_offline_document_issuance after insert or update of status,investment_id on public.offline_historical_submissions
  for each row execute function public.queue_actual_offline_document_issuance();

-- Backfill approved actual records without reapproval, payment collection, or
-- changes to historical transaction data.
insert into public.offline_actual_document_issuance(submission_id,investor_id,document_type)
select s.id,s.user_id,t.document_type
from public.offline_historical_submissions s cross join (values ('agreement'),('receipt')) as t(document_type)
where s.status='approved' and s.investment_id is not null
  and not exists (select 1 from public.offline_synthetic_approvals sample where sample.submission_id=s.id)
on conflict(submission_id,document_type) do nothing;

create function public.retry_actual_offline_document_issuance(p_submission uuid,p_type text) returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
  update public.offline_actual_document_issuance set status='pending_issuance',last_error=null,updated_at=now()
    where submission_id=p_submission and document_type=p_type and status='generation_failed';
  if not found then raise exception 'Document issuance is not retryable'; end if;
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
    values(auth.uid(),'admin','retry_actual_offline_document_issuance','offline_actual_document_issuance',p_submission,jsonb_build_object('document_type',p_type));
end $$;
revoke all on function public.retry_actual_offline_document_issuance(uuid,text) from public,anon,service_role;
grant execute on function public.retry_actual_offline_document_issuance(uuid,text) to authenticated;
