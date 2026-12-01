-- Keep retries for existing sample approvals byte-compatible; new samples use
-- the corrected company details supplied by the administrator.
alter table public.offline_synthetic_approvals
  add column company_profile text not null default 'legacy'
  check (company_profile in ('legacy', 'fvg_global'));
alter table public.offline_synthetic_approvals alter column company_profile set default 'fvg_global';

create or replace function public.get_synthetic_offline_document_source(p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare snapshot jsonb;
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 select source_snapshot || jsonb_build_object('company_profile',company_profile) into snapshot
 from public.offline_synthetic_approvals where submission_id=p_submission;
 if snapshot is null then raise exception 'Synthetic approval unavailable'; end if;
 return snapshot;
end $$;
