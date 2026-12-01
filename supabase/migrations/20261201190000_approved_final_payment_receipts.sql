-- The exact supplied receipt artwork is approved once by an administrator.
-- No client can select a different template or bypass a verified payment record.
create table public.offline_final_receipt_templates (
  template_key text primary key check (template_key = 'fusion_ventures_digital_payment_receipt'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  approved_at timestamptz not null default now(),
  approved_by uuid not null references auth.users(id) on delete restrict
);
alter table public.offline_final_receipt_templates enable row level security;
revoke all on public.offline_final_receipt_templates from public, anon, authenticated, service_role;

-- A verified payment can have exactly one system-generated final receipt.
create unique index offline_document_finalizations_one_final_receipt
  on public.offline_document_finalizations(submission_id)
  where document_type = 'receipt';

create function public.approve_final_receipt_template(p_template_sha256 text) returns void
language plpgsql security definer set search_path='' as $f$
begin
  if auth.uid() is null or not coalesce(public.is_investment_admin(), false) then raise exception 'Administrator access required'; end if;
  if p_template_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'Invalid receipt template'; end if;
  insert into public.offline_final_receipt_templates(template_key,sha256,approved_by)
  values('fusion_ventures_digital_payment_receipt',p_template_sha256,auth.uid())
  on conflict (template_key) do nothing;
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
  values(auth.uid(),'admin','approve_final_receipt_template','offline_final_receipt_templates','fusion_ventures_digital_payment_receipt',jsonb_build_object('sha256',p_template_sha256));
end $f$;

create function public.final_receipt_template_approved() returns boolean
language plpgsql security definer set search_path='' as $f$
begin
  if auth.uid() is null or not coalesce(public.is_investment_admin(), false) then raise exception 'Administrator access required'; end if;
  return exists(select 1 from public.offline_final_receipt_templates where template_key='fusion_ventures_digital_payment_receipt');
end $f$;

create function public.get_final_offline_receipt_source(p_submission uuid) returns jsonb
language plpgsql security definer set search_path='' as $f$
declare source jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_investment_admin(), false) then raise exception 'Administrator access required'; end if;
  if not exists(select 1 from public.offline_final_receipt_templates where template_key='fusion_ventures_digital_payment_receipt') then raise exception 'Final receipt template is not approved'; end if;
  if exists(select 1 from public.offline_document_finalizations where submission_id=p_submission and document_type='receipt') then raise exception 'Final receipt already issued'; end if;
  source := public.get_actual_offline_document_source(p_submission);
  return source;
end $f$;

create function public.issue_generated_final_offline_receipt(p_submission uuid,p_document uuid,p_template_sha256 text) returns uuid
language plpgsql security definer set search_path='' as $f$
declare source jsonb; doc public.offline_investor_documents; result uuid;
begin
  if auth.uid() is null or not coalesce(public.is_investment_admin(), false) then raise exception 'Administrator access required'; end if;
  if not exists(select 1 from public.offline_final_receipt_templates where template_key='fusion_ventures_digital_payment_receipt' and sha256=p_template_sha256) then raise exception 'Final receipt template is not approved'; end if;
  source := public.get_actual_offline_document_source(p_submission);
  select * into doc from public.offline_investor_documents where id=p_document;
  if doc.id is null or doc.investor_id <> (source->>'investor_id')::uuid or doc.document_type <> 'receipt' or doc.title <> 'Payment Receipt' then raise exception 'Final receipt does not match verified record'; end if;
  insert into public.offline_document_finalizations(submission_id,investor_id,document_type,document_id,version,status,issued_at,issued_by)
  values(p_submission,(source->>'investor_id')::uuid,'receipt',p_document,1,'issued',now(),auth.uid()) returning id into result;
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
  values(auth.uid(),'admin','issue_generated_final_receipt','offline_document_finalizations',result,jsonb_build_object('submission_id',p_submission,'document_id',p_document,'template_sha256',p_template_sha256));
  return result;
end $f$;

revoke all on function public.approve_final_receipt_template(text) from public, anon, service_role;
revoke all on function public.final_receipt_template_approved() from public, anon, service_role;
revoke all on function public.get_final_offline_receipt_source(uuid) from public, anon, service_role;
revoke all on function public.issue_generated_final_offline_receipt(uuid,uuid,text) from public, anon, service_role;
grant execute on function public.approve_final_receipt_template(text) to authenticated;
grant execute on function public.final_receipt_template_approved() to authenticated;
grant execute on function public.get_final_offline_receipt_source(uuid) to authenticated;
grant execute on function public.issue_generated_final_offline_receipt(uuid,uuid,text) to authenticated;
