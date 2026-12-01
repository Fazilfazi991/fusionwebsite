-- Explicitly designated synthetic approvals only; existing records are never relabeled.
create table public.offline_synthetic_approvals (
 submission_id uuid primary key references public.offline_historical_submissions(id),
 investment_id uuid not null unique references public.offline_investments(id),
 designated_by uuid not null references auth.users(id),
 review_key uuid not null unique,
 source_snapshot jsonb not null,
 created_at timestamptz not null default now()
);
alter table public.offline_synthetic_approvals enable row level security;
revoke all on public.offline_synthetic_approvals from public,anon,authenticated,service_role;
create trigger offline_synthetic_approvals_immutable before update or delete on public.offline_synthetic_approvals for each row execute function public.offline_record_immutable();

create function public.review_synthetic_offline_submission(p_submission uuid,p_evidence_reference text,p_key uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare r public.offline_historical_submissions; marker public.offline_synthetic_approvals; snapshot jsonb;
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'READ COMMITTED required'; end if;
 if p_submission is null or p_key is null then raise exception 'Invalid review'; end if;
 select * into r from public.offline_historical_submissions where id=p_submission for update;
 if r.id is null then raise exception 'Submission unavailable'; end if;
 if r.status <> 'submitted' then
  select * into marker from public.offline_synthetic_approvals where submission_id=p_submission;
  if marker.submission_id is null or marker.review_key<>p_key or marker.designated_by<>auth.uid() then raise exception 'Submission already reviewed'; end if;
  perform public.review_completed_offline_transaction(p_submission,'approved',p_evidence_reference,p_key);
  return p_submission;
 end if;
 perform public.review_completed_offline_transaction(p_submission,'approved',p_evidence_reference,p_key);
 select * into r from public.offline_historical_submissions where id=p_submission;
 select jsonb_build_object('submission_id',r.id,'investment_id',i.id,'investor_id',i.investor_id,
   'full_name',p.full_name,'email',u.email,'mobile',p.mobile,'address',p.address,
   'identity_type',p.identity_type,'masked_identity',p.masked_identity,
   'reference',i.reference,'principal_minor',i.principal_minor,'start_date',i.start_date,'maturity_date',i.maturity_date)
 into snapshot from public.offline_investments i join public.investor_profiles p on p.user_id=i.investor_id join auth.users u on u.id=i.investor_id where i.id=r.investment_id;
 if snapshot is null then raise exception 'Approved record unavailable'; end if;
 insert into public.offline_synthetic_approvals(submission_id,investment_id,designated_by,review_key,source_snapshot) values(r.id,r.investment_id,auth.uid(),p_key,snapshot);
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(auth.uid(),'admin','designate_synthetic_offline_approval','offline_synthetic_approvals',r.id,jsonb_build_object('investment_id',r.investment_id,'synthetic',true));
 return r.id;
end $$;
revoke all on function public.review_synthetic_offline_submission(uuid,text,uuid) from public,anon,service_role;
grant execute on function public.review_synthetic_offline_submission(uuid,text,uuid) to authenticated;

create function public.get_synthetic_offline_document_source(p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare snapshot jsonb;
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 select source_snapshot into snapshot from public.offline_synthetic_approvals where submission_id=p_submission;
 if snapshot is null then raise exception 'Synthetic approval unavailable'; end if;
 return snapshot;
end $$;
revoke all on function public.get_synthetic_offline_document_source(uuid) from public,anon,service_role;
grant execute on function public.get_synthetic_offline_document_source(uuid) to authenticated;
