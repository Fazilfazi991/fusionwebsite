-- The supplied artwork is not an approved executed agreement or receipt.
-- These jobs produce privately stored, clearly watermarked DRAFT documents for
-- already verified offline records only. Administrators can still upload an
-- approved final document through the existing immutable document workflow.
create table public.offline_actual_document_jobs (
  submission_id uuid not null references public.offline_historical_submissions(id) on delete restrict,
  document_type text not null check (document_type in ('agreement','receipt')),
  document_id uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now(),
  primary key (submission_id,document_type)
);
alter table public.offline_actual_document_jobs enable row level security;
revoke all on public.offline_actual_document_jobs from public,anon,authenticated,service_role;
create trigger offline_actual_document_jobs_immutable before update or delete on public.offline_actual_document_jobs
  for each row execute function public.offline_record_immutable();

create function public.get_actual_offline_document_source(p_submission uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
  select jsonb_build_object(
    'submission_id',s.id,'investment_id',i.id,'investor_id',p.user_id,
    'full_name',p.full_name,'email',u.email,'mobile',p.mobile,'address',p.address,
    'identity_type',p.identity_type,'masked_identity',p.masked_identity,
    'reference',i.reference,'transaction_reference',s.transaction_reference,
    'principal_minor',i.principal_minor,'payment_date',s.transaction_date,
    'start_date',i.start_date,'maturity_date',i.maturity_date
  ) into result
  from public.offline_historical_submissions s
  join public.offline_investments i on i.id=s.investment_id and i.investor_id=s.user_id
  join public.investor_profiles p on p.user_id=s.user_id
  join auth.users u on u.id=s.user_id
  where s.id=p_submission and s.status='approved'
    and not exists (select 1 from public.offline_synthetic_approvals sample where sample.submission_id=s.id);
  if result is null then raise exception 'Verified actual record unavailable'; end if;
  return result;
end $$;
revoke all on function public.get_actual_offline_document_source(uuid) from public,anon,service_role;
grant execute on function public.get_actual_offline_document_source(uuid) to authenticated;

create function public.reserve_actual_offline_document_drafts(p_submission uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform public.get_actual_offline_document_source(p_submission);
  update public.offline_actual_document_issuance
    set status='generating',last_error=null,updated_at=now()
    where submission_id=p_submission and document_id is null and status in ('pending_issuance','generation_failed','generating');
  if not found then
    if not exists(select 1 from public.offline_actual_document_issuance where submission_id=p_submission and status='available') then
      raise exception 'Document issuance is unavailable';
    end if;
  end if;
  insert into public.offline_actual_document_jobs(submission_id,document_type)
    select p_submission,t.document_type from (values ('agreement'),('receipt')) as t(document_type)
    where exists (select 1 from public.offline_actual_document_issuance x where x.submission_id=p_submission and x.document_type=t.document_type and x.document_id is null)
    on conflict(submission_id,document_type) do nothing;
  select jsonb_object_agg(document_type,document_id) into result
    from public.offline_actual_document_jobs where submission_id=p_submission;
  if result is null or not (result ? 'agreement') or not (result ? 'receipt') then
    raise exception 'Document draft jobs unavailable';
  end if;
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
    values(auth.uid(),'admin','reserve_actual_offline_document_drafts','offline_actual_document_issuance',p_submission,jsonb_build_object('draft',true));
  return result;
end $$;
revoke all on function public.reserve_actual_offline_document_drafts(uuid) from public,anon,service_role;
grant execute on function public.reserve_actual_offline_document_drafts(uuid) to authenticated;

create function public.complete_actual_offline_document_draft(p_submission uuid,p_type text,p_sha256 text,p_size integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare job public.offline_actual_document_jobs; issuance public.offline_actual_document_issuance; path text; doc public.offline_investor_documents; inserted integer;
begin
  perform public.get_actual_offline_document_source(p_submission);
  if p_type not in ('agreement','receipt') or p_sha256 !~ '^[0-9a-f]{64}$' or p_size not between 5 and 4194304 then raise exception 'Invalid document draft'; end if;
  select * into job from public.offline_actual_document_jobs where submission_id=p_submission and document_type=p_type;
  select * into issuance from public.offline_actual_document_issuance where submission_id=p_submission and document_type=p_type for update;
  if job.document_id is null or issuance.submission_id is null or issuance.document_id is not null then raise exception 'Document draft unavailable'; end if;
  path := issuance.investor_id::text || '/offline-documents/' || job.document_id::text || '.pdf';
  if not exists(select 1 from storage.buckets where id='investor-private' and public=false)
    or not exists(select 1 from storage.objects where bucket_id='investor-private' and name=path and metadata->>'size'=p_size::text) then raise exception 'Private draft unavailable'; end if;
  insert into public.offline_investor_documents(id,investor_id,title,document_type,storage_path,sha256,size_bytes,uploaded_by)
    values(job.document_id,issuance.investor_id,
      case when p_type='agreement' then 'Draft investment record - not executed' else 'Draft payment record - not an official receipt' end,
      p_type,path,p_sha256,p_size,auth.uid()) on conflict(id) do nothing;
  get diagnostics inserted = row_count;
  select * into doc from public.offline_investor_documents where id=job.document_id;
  if doc.id is null or doc.investor_id<>issuance.investor_id or doc.sha256<>p_sha256 or doc.size_bytes<>p_size or doc.storage_path<>path then raise exception 'Document draft integrity conflict'; end if;
  update public.offline_actual_document_issuance set document_id=job.document_id,status='available',last_error=null,updated_at=now()
    where submission_id=p_submission and document_type=p_type;
  if inserted=1 then
    insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
      values(auth.uid(),'admin','generate_actual_offline_document_draft','offline_investor_documents',job.document_id,jsonb_build_object('submission_id',p_submission,'document_type',p_type,'draft',true,'sha256',p_sha256));
  end if;
  return job.document_id;
end $$;
revoke all on function public.complete_actual_offline_document_draft(uuid,text,text,integer) from public,anon,service_role;
grant execute on function public.complete_actual_offline_document_draft(uuid,text,text,integer) to authenticated;

create function public.fail_actual_offline_document_draft(p_submission uuid,p_type text,p_error text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
  if p_type not in ('agreement','receipt') or p_error is null or length(p_error) not between 1 and 300 then raise exception 'Invalid issuance failure'; end if;
  update public.offline_actual_document_issuance set status='generation_failed',last_error=p_error,updated_at=now()
    where submission_id=p_submission and document_type=p_type and document_id is null;
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
    values(auth.uid(),'admin','fail_actual_offline_document_draft','offline_actual_document_issuance',p_submission,jsonb_build_object('document_type',p_type));
end $$;
revoke all on function public.fail_actual_offline_document_draft(uuid,text,text) from public,anon,service_role;
grant execute on function public.fail_actual_offline_document_draft(uuid,text,text) to authenticated;
