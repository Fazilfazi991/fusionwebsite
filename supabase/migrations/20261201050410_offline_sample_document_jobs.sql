-- Jobs exist only for explicitly designated synthetic approvals. Immutable IDs
-- make retries and concurrent generation converge on the same private objects.
create table public.offline_sample_document_jobs (
 submission_id uuid not null references public.offline_synthetic_approvals(submission_id),
 document_type text not null check(document_type in ('agreement','receipt')),
 document_id uuid not null unique default gen_random_uuid(),
 primary key(submission_id,document_type)
);
alter table public.offline_sample_document_jobs enable row level security;
revoke all on public.offline_sample_document_jobs from public,anon,authenticated,service_role;
create trigger offline_sample_jobs_immutable before update or delete on public.offline_sample_document_jobs for each row execute function public.offline_record_immutable();

create function public.reserve_offline_sample_documents(p_submission uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 if not exists(select 1 from public.offline_synthetic_approvals where submission_id=p_submission) then raise exception 'Synthetic approval unavailable'; end if;
 insert into public.offline_sample_document_jobs(submission_id,document_type) values(p_submission,'agreement'),(p_submission,'receipt') on conflict(submission_id,document_type) do nothing;
 select jsonb_object_agg(document_type,document_id) into result from public.offline_sample_document_jobs where submission_id=p_submission;
 return result;
end $$;
revoke all on function public.reserve_offline_sample_documents(uuid) from public,anon,service_role;
grant execute on function public.reserve_offline_sample_documents(uuid) to authenticated;

create function public.complete_offline_sample_document(p_submission uuid,p_type text,p_sha256 text,p_size integer) returns uuid language plpgsql security definer set search_path='' as $$
declare job public.offline_sample_document_jobs; marker public.offline_synthetic_approvals; existing public.offline_investor_documents; path text; inserted integer;
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 if p_type not in ('agreement','receipt') or p_sha256 !~ '^[0-9a-f]{64}$' or p_size not between 5 and 4194304 then raise exception 'Invalid sample'; end if;
 select * into job from public.offline_sample_document_jobs where submission_id=p_submission and document_type=p_type;
 select * into marker from public.offline_synthetic_approvals where submission_id=p_submission;
 if job.document_id is null or marker.submission_id is null then raise exception 'Sample job unavailable'; end if;
 path := (marker.source_snapshot->>'investor_id') || '/offline-documents/' || job.document_id::text || '.pdf';
 if not exists(select 1 from storage.buckets where id='investor-private' and public=false) or not exists(select 1 from storage.objects where bucket_id='investor-private' and name=path and metadata->>'size'=p_size::text) then raise exception 'Private sample unavailable'; end if;
 insert into public.offline_investor_documents(id,investor_id,title,document_type,storage_path,sha256,size_bytes,uploaded_by)
 values(job.document_id,(marker.source_snapshot->>'investor_id')::uuid,case when p_type='agreement' then 'Sample agreement - not legally binding' else 'Simulated receipt - not proof of payment' end,p_type,path,p_sha256,p_size,auth.uid()) on conflict(id) do nothing;
 get diagnostics inserted = row_count;
 select * into existing from public.offline_investor_documents where id=job.document_id;
 if existing.sha256<>p_sha256 or existing.size_bytes<>p_size or existing.storage_path<>path then raise exception 'Sample integrity conflict'; end if;
 if inserted=1 then
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(auth.uid(),'admin','generate_offline_sample_document','offline_investor_documents',job.document_id,jsonb_build_object('submission_id',p_submission,'type',p_type,'sha256',p_sha256));
 end if;
 return job.document_id;
end $$;
revoke all on function public.complete_offline_sample_document(uuid,text,text,integer) from public,anon,service_role;
grant execute on function public.complete_offline_sample_document(uuid,text,text,integer) to authenticated;

create function public.list_offline_sample_status() returns table(submission_id uuid, documents_ready boolean)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 return query select a.submission_id, count(d.id)=2
 from public.offline_synthetic_approvals a
 left join public.offline_sample_document_jobs j on j.submission_id=a.submission_id
 left join public.offline_investor_documents d on d.id=j.document_id
 group by a.submission_id;
end $$;
revoke all on function public.list_offline_sample_status() from public,anon,service_role;
grant execute on function public.list_offline_sample_status() to authenticated;
