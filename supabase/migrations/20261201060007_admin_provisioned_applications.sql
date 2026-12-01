alter table public.investor_profiles drop constraint if exists investor_profiles_identity_type_check;
alter table public.investor_profiles add constraint investor_profiles_identity_type_check check(identity_type in ('PAN','Aadhaar','Passport','Other'));
-- Pending applications hold no Auth account and grant no investor access.
create table public.offline_applications (
 id uuid primary key default gen_random_uuid(), name text not null, mobile text not null,
 email text not null unique check(email=lower(email)), address text not null,
 identity_type text not null, identity_last4 text not null,
 reference text not null, amount_minor bigint not null check(amount_minor between 1 and 100000000000),
 transaction_date date not null check(transaction_date<=current_date),
 status text not null default 'pending_verification' check(status in ('pending_verification','provisioning','approved','rejected')),
 auth_user_id uuid unique, claim_token uuid, claim_until timestamptz, reviewed_by uuid references auth.users(id),
 evidence_reference text, synthetic boolean, submission_id uuid references public.offline_historical_submissions(id),
 created_at timestamptz not null default now(), reviewed_at timestamptz
);
create unique index offline_applications_reference on public.offline_applications(upper(reference));
alter table public.offline_applications enable row level security;
revoke all on public.offline_applications from public,anon,authenticated,service_role;
grant insert(name,mobile,email,address,identity_type,identity_last4,reference,amount_minor,transaction_date) on public.offline_applications to service_role;
grant select on public.offline_applications to authenticated;
create policy application_admin_read on public.offline_applications for select to authenticated using ((select public.is_investment_admin()));

create table public.investor_password_requirements(user_id uuid primary key references auth.users(id), required boolean not null default true, changed_at timestamptz);
alter table public.investor_password_requirements enable row level security;
revoke all on public.investor_password_requirements from public,anon,authenticated,service_role;
grant select,update(required,changed_at) on public.investor_password_requirements to service_role;
create function public.investor_password_change_required() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.investor_password_requirements where user_id=auth.uid() and required)
$$;
revoke all on function public.investor_password_change_required() from public,anon;
grant execute on function public.investor_password_change_required() to authenticated,service_role;

create function public.claim_offline_application(p_id uuid,p_decision text,p_evidence text,p_synthetic boolean,p_claim uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.offline_applications;
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 if p_claim is null or p_evidence is null or length(btrim(p_evidence)) not between 1 and 300 or p_decision is null or p_decision not in ('approved','rejected') or p_synthetic is null then raise exception 'Invalid review'; end if;
 select * into r from public.offline_applications where id=p_id for update;
 if r.id is null or r.status in ('approved','rejected') or (r.status='provisioning' and r.claim_until>now()) then raise exception 'Application already reviewed or being processed'; end if;
 if p_decision='rejected' and r.status='provisioning' then raise exception 'Finish the existing approval first'; end if;
 update public.offline_applications set status=case when p_decision='approved' then 'provisioning' else 'rejected' end,
 auth_user_id=case when p_decision='approved' then coalesce(auth_user_id,gen_random_uuid()) else null end,
 claim_token=p_claim,claim_until=now()+interval '2 minutes',reviewed_by=auth.uid(),evidence_reference=btrim(p_evidence),synthetic=p_synthetic,reviewed_at=now()
 where id=p_id returning * into r;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(auth.uid(),'admin','review_offline_application','offline_applications',r.id,jsonb_build_object('status',r.status,'synthetic',r.synthetic));
 return to_jsonb(r);
end $$;
revoke all on function public.claim_offline_application(uuid,text,text,boolean,uuid) from public,anon,service_role;
grant execute on function public.claim_offline_application(uuid,text,text,boolean,uuid) to authenticated;

create function public.finish_offline_application(p_id uuid,p_claim uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.offline_applications; u auth.users; sid uuid;
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 select * into r from public.offline_applications where id=p_id for update;
 if r.status is distinct from 'provisioning' or r.claim_token is distinct from p_claim or r.reviewed_by is distinct from auth.uid() or r.claim_until<=now() then raise exception 'Approval claim unavailable'; end if;
 select * into u from auth.users where id=r.auth_user_id;
 if u.id is null or lower(u.email) is distinct from r.email or u.email_confirmed_at is null or u.raw_app_meta_data->>'offline_application_id' is distinct from r.id::text or u.raw_app_meta_data->>'must_change_password' is distinct from 'true' then raise exception 'Provisioned account mismatch'; end if;
 if exists(select 1 from public.investor_profiles where user_id=u.id) then raise exception 'Existing account cannot be linked'; end if;
 insert into public.investor_profiles(user_id,investor_reference,full_name,mobile,address,identity_type,masked_identity,account_status,onboarding_status,approved_at)
 values(u.id,'FVG-I-'||r.id::text,r.name,r.mobile,r.address,case when r.synthetic then null else r.identity_type end,case when r.synthetic then null else '****'||r.identity_last4 end,'active','active',now());
 insert into public.investor_password_requirements(user_id) values(u.id);
 insert into public.offline_historical_submissions(user_id,transaction_reference,amount_minor,transaction_date,idempotency_key)
 values(u.id,r.reference,r.amount_minor,r.transaction_date,r.id) returning id into sid;
 if r.synthetic then perform public.review_synthetic_offline_submission(sid,r.evidence_reference,r.id);
 else perform public.review_completed_offline_transaction(sid,'approved',r.evidence_reference,r.id); end if;
 update public.offline_applications set status='approved',submission_id=sid,claim_token=null,claim_until=null where id=r.id;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(auth.uid(),'admin','activate_offline_application','offline_applications',r.id,jsonb_build_object('user_id',u.id,'email_ownership_verified',false,'password_change_required',true));
 return sid;
end $$;
revoke all on function public.finish_offline_application(uuid,uuid) from public,anon,service_role;
grant execute on function public.finish_offline_application(uuid,uuid) to authenticated;

-- Restrictive policies protect every current public investor table and private
-- Storage rows even when an old permissive policy would otherwise grant access.
do $$ declare t record; begin
 for t in select tablename from pg_tables where schemaname='public' and rowsecurity and tablename<>'investor_password_requirements' and (tablename like 'invest%' or tablename like 'offline_%' or tablename like 'sandbox_%' or tablename like 'ledger_%' or tablename in ('payment_submissions','withdrawal_requests','reinvestment_requests','admin_audit_logs')) loop
 execute format('create policy initial_password_gate on public.%I as restrictive for all to authenticated using (not (select public.investor_password_change_required())) with check (not (select public.investor_password_change_required()))',t.tablename);
 end loop;
end $$;
create policy initial_password_gate on storage.objects as restrictive for all to authenticated using (not (select public.investor_password_change_required())) with check (not (select public.investor_password_change_required()));
create or replace function public.offline_investor_is_active() returns boolean language sql stable security definer set search_path='' as $$
 select not public.investor_password_change_required() and exists(select 1 from auth.users u join public.investor_profiles p on p.user_id=u.id where u.id=auth.uid() and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<now()) and p.account_status='active' and p.onboarding_status='active')
$$;
create or replace function public.is_active_verified_offline_investor() returns boolean language sql stable security definer set search_path='' as $$ select public.offline_investor_is_active() $$;
-- Server-only completion after Auth reports a successful password change.
create function public.complete_initial_investor_password(p_user uuid) returns void language plpgsql security definer set search_path='' as $$
begin
 update public.investor_password_requirements set required=false,changed_at=now() where user_id=p_user and required;
 if not found then raise exception 'Password setup unavailable'; end if;
 update auth.users set raw_app_meta_data=jsonb_set(raw_app_meta_data,'{must_change_password}','false'::jsonb) where id=p_user;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(p_user,'investor','complete_initial_password','investor_password_requirements',p_user,jsonb_build_object('required',false));
end $$;
revoke all on function public.complete_initial_investor_password(uuid) from public,anon,authenticated;
grant execute on function public.complete_initial_investor_password(uuid) to service_role;
revoke update on public.investor_password_requirements from service_role;
revoke update(required,changed_at) on public.investor_password_requirements from service_role;

-- Also guard SECURITY DEFINER investor RPCs, which otherwise bypass RLS.
-- Keep signatures, grants, owners and all existing function bodies intact.
do $$ declare f record; definition text; begin
 for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang where n.nspname='public' and p.prosecdef and (p.proname ~ '(investor|investment|sandbox|offline|onboarding|invitation)' or p.proname in ('record_submission_file_access','set_submitted_amount_minor','submit_completed_offline_transaction','review_completed_offline_transaction')) and l.lanname='plpgsql' and p.prorettype<>'trigger'::regtype and has_function_privilege('authenticated',p.oid,'EXECUTE') loop
 definition:=pg_get_functiondef(f.oid);
 definition:=regexp_replace(definition,'\mBEGIN\M','BEGIN IF public.investor_password_change_required() THEN RAISE EXCEPTION ''Change your temporary password before continuing''; END IF;','i');
 execute definition;
 end loop;
end $$;

create or replace function public.offline_applicant_can_submit() returns boolean language sql stable security definer set search_path='' as $$
 select not public.investor_password_change_required() and exists(select 1 from auth.users u join public.investor_profiles p on p.user_id=u.id where u.id=auth.uid() and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<now()) and ((p.account_status='active' and p.onboarding_status='active') or (p.account_status='suspended' and p.onboarding_status in ('details_submitted','payment_verification_pending','correction_required') and exists(select 1 from public.offline_pending_access m where m.user_id=p.user_id and m.state='pending') and exists(select 1 from public.investor_invitations i where i.auth_user_id=p.user_id and i.self_registered=true and i.status='consumed' and i.expires_at>now()))))
$$;
