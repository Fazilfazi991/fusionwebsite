-- Final documents are linked only after a verified record and an administrator's
-- explicit review.  The PDF itself is uploaded through the existing private
-- immutable document workflow; this table preserves every issued version.
create table public.offline_document_finalizations (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.offline_historical_submissions(id) on delete restrict,
  investor_id uuid not null references auth.users(id) on delete restrict,
  document_type text not null check (document_type in ('agreement','receipt')),
  document_id uuid not null references public.offline_investor_documents(id) on delete restrict,
  version integer not null check (version > 0),
  status text not null check (status in ('reviewed','issued')),
  -- An issued agreement must be backed by the uploaded signed PDF itself.
  -- A client-provided acknowledgement or timestamp is not evidence of signature.
  signed_agreement_document_id uuid references public.offline_investor_documents(id) on delete restrict,
  issued_at timestamptz,
  issued_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (submission_id, document_type, version),
  unique (document_id)
);
alter table public.offline_document_finalizations enable row level security;
revoke all on public.offline_document_finalizations from public, anon, authenticated, service_role;
grant select (submission_id,investor_id,document_type,document_id,version,status,agreement_accepted_at,issued_at,created_at) on public.offline_document_finalizations to authenticated;
create policy offline_document_finalizations_read on public.offline_document_finalizations for select to authenticated using (
  investor_id = auth.uid() or public.is_investment_admin()
);
create trigger offline_document_finalizations_immutable before update or delete on public.offline_document_finalizations for each row execute function public.offline_record_immutable();

create function public.issue_final_offline_document(p_submission uuid,p_type text,p_document uuid,p_signed_agreement_document uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare source jsonb; doc public.offline_investor_documents; next_version integer; result uuid;
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 if p_type not in ('agreement','receipt') then raise exception 'Invalid document type'; end if;
 source := public.get_actual_offline_document_source(p_submission);
 select * into doc from public.offline_investor_documents where id=p_document;
 if doc.id is null or doc.investor_id <> (source->>'investor_id')::uuid or doc.document_type <> p_type then raise exception 'Final document does not match verified record'; end if;
 if p_type='agreement' and p_signed_agreement_document is distinct from p_document then
   raise exception 'A signed agreement PDF must be uploaded before agreement issuance';
 end if;
 if p_type='receipt' and p_signed_agreement_document is not null then
   raise exception 'Receipt issuance cannot include signed agreement evidence';
 end if;
 select coalesce(max(version),0)+1 into next_version from public.offline_document_finalizations where submission_id=p_submission and document_type=p_type;
 insert into public.offline_document_finalizations(submission_id,investor_id,document_type,document_id,version,status,signed_agreement_document_id,issued_at,issued_by)
 values(p_submission,(source->>'investor_id')::uuid,p_type,p_document,next_version,'issued',p_signed_agreement_document,now(),auth.uid()) returning id into result;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
 values(auth.uid(),'admin','issue_final_offline_document','offline_document_finalizations',result,jsonb_build_object('submission_id',p_submission,'document_type',p_type,'version',next_version,'document_id',p_document));
 return result;
end $$;
revoke all on function public.issue_final_offline_document(uuid,text,uuid,uuid) from public,anon,service_role;
grant execute on function public.issue_final_offline_document(uuid,text,uuid,uuid) to authenticated;
