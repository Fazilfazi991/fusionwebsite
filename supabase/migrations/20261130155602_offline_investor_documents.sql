-- Documents are files already approved outside the portal. No agreement or
-- receipt is generated and no payment or financial record is created here.
create table public.offline_investor_documents (
  id uuid primary key,
  investor_id uuid not null references auth.users(id) on delete restrict,
  title text not null check (length(btrim(title)) between 1 and 120),
  document_type text not null check (document_type in ('agreement','receipt','other')),
  storage_path text not null unique,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes integer not null check (size_bytes between 5 and 4194304),
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (storage_path = investor_id::text || '/offline-documents/' || id::text || '.pdf')
);
create index offline_investor_documents_owner_idx on public.offline_investor_documents(investor_id, created_at desc);
alter table public.offline_investor_documents enable row level security;
revoke all on public.offline_investor_documents from public, anon, authenticated, service_role;
grant select (id, investor_id, title, document_type, created_at) on public.offline_investor_documents to authenticated;
create function public.is_active_verified_offline_investor() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from auth.users u join public.investor_profiles p on p.user_id=u.id
    where u.id=auth.uid() and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
      and p.account_status='active' and p.onboarding_status='active'
  )
$$;
revoke all on function public.is_active_verified_offline_investor() from public, anon, service_role;
grant execute on function public.is_active_verified_offline_investor() to authenticated;
create policy offline_investor_documents_read on public.offline_investor_documents for select to authenticated using (
  (select public.is_investment_admin()) or (investor_id = (select auth.uid()) and (select public.is_active_verified_offline_investor()))
);

create function public.reject_offline_document_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Offline document records are immutable';
end $$;
revoke all on function public.reject_offline_document_mutation() from public, anon, authenticated, service_role;
create trigger offline_document_immutable before update or delete on public.offline_investor_documents
for each row execute function public.reject_offline_document_mutation();

-- Storage is checked before metadata is registered. The path is derived from
-- the document and investor IDs and cannot be chosen by an API caller.
create function public.register_offline_investor_document(p_id uuid, p_investor_id uuid, p_title text, p_document_type text, p_sha256 text, p_size integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare path text; clean_title text := btrim(p_title);
begin
  if auth.uid() is null or not coalesce((select public.is_investment_admin()), false) then raise exception 'Administrator access required'; end if;
  if p_id is null or p_investor_id is null or clean_title is null or length(clean_title) not between 1 and 120 or p_document_type is null or p_document_type not in ('agreement','receipt','other') or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' or p_size is null or p_size not between 5 and 4194304 then raise exception 'Invalid document metadata'; end if;
  if not exists (select 1 from public.investor_profiles where user_id=p_investor_id) then raise exception 'Investor not found'; end if;
  path := p_investor_id::text || '/offline-documents/' || p_id::text || '.pdf';
  if not exists (select 1 from storage.buckets where id='investor-private' and public=false) or not exists (select 1 from storage.objects where bucket_id='investor-private' and name=path and metadata->>'size'=p_size::text) then raise exception 'Private document unavailable'; end if;
  insert into public.offline_investor_documents(id,investor_id,title,document_type,storage_path,sha256,size_bytes,uploaded_by)
    values(p_id,p_investor_id,clean_title,p_document_type,path,p_sha256,p_size,auth.uid());
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
    values(auth.uid(),'admin','register_offline_investor_document','offline_investor_documents',p_id,jsonb_build_object('investor_id',p_investor_id,'document_type',p_document_type,'sha256',p_sha256));
  return p_id;
end $$;
revoke all on function public.register_offline_investor_document(uuid,uuid,text,text,text,integer) from public, anon, service_role;
grant execute on function public.register_offline_investor_document(uuid,uuid,text,text,text,integer) to authenticated;

-- The response is consumed only by the server, which retrieves and checks
-- the private object after this function authorizes and audits each access.
create function public.authorize_offline_investor_document_access(p_document_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare doc public.offline_investor_documents; admin boolean;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  admin := coalesce((select public.is_investment_admin()), false);
  select * into doc from public.offline_investor_documents where id=p_document_id;
  if not found or (not admin and (doc.investor_id <> auth.uid() or not (select public.is_active_verified_offline_investor()))) then raise exception 'Document access denied'; end if;
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
    values(auth.uid(),case when admin then 'admin' else 'investor' end,'view_offline_investor_document','offline_investor_documents',doc.id,jsonb_build_object('investor_id',doc.investor_id));
  return jsonb_build_object('path',doc.storage_path,'sha256',doc.sha256);
end $$;
revoke all on function public.authorize_offline_investor_document_access(uuid) from public, anon, service_role;
grant execute on function public.authorize_offline_investor_document_access(uuid) to authenticated;
