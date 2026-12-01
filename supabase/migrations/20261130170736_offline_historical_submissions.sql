-- Records only information about a transaction the applicant states has
-- already happened offline. It provides no payment instructions or collection.
create table public.offline_historical_submissions (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id),
 transaction_reference text not null check (transaction_reference ~ '^[A-Za-z0-9][A-Za-z0-9/-]{5,63}$'),
 amount_minor bigint not null check (amount_minor between 1 and 100000000000), transaction_date date not null check(transaction_date<=current_date),
 status text not null default 'submitted' check(status in ('submitted','approved','rejected')),
 idempotency_key uuid not null, reviewed_by uuid references auth.users(id), reviewed_at timestamptz,
 review_key uuid unique, review_note text, investment_id uuid references public.offline_investments(id),
 created_at timestamptz not null default now(), unique(user_id,idempotency_key)
);
create unique index offline_historical_reference_unique on public.offline_historical_submissions(upper(transaction_reference));
alter table public.offline_historical_submissions enable row level security;
revoke all on public.offline_historical_submissions from public,anon,authenticated,service_role;
grant select(id,user_id,transaction_reference,amount_minor,transaction_date,status,investment_id,created_at) on public.offline_historical_submissions to authenticated;
-- Explicit eligibility for newly registered applicants only. Existing ambiguous
-- pending profiles do not receive a marker. A suspension or rejection revokes it.
create table public.offline_pending_access (
 user_id uuid primary key references public.investor_profiles(user_id),
 state text not null default 'pending' check(state in ('pending','revoked','consumed')),
 created_at timestamptz not null default now(), changed_at timestamptz not null default now()
);
alter table public.offline_pending_access enable row level security;
revoke all on public.offline_pending_access from public,anon,authenticated,service_role;
grant select(user_id,state) on public.offline_pending_access to service_role;
create function public.offline_pending_profile_insert() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.account_status='suspended' and new.onboarding_status='invited' and exists(select 1 from public.investor_invitations i where i.auth_user_id=new.user_id and i.self_registered=true and i.status='consumed') then
   insert into public.offline_pending_access(user_id) values(new.user_id);
 end if;
 return new;
end $$;
create trigger offline_pending_profile_created after insert on public.investor_profiles for each row execute function public.offline_pending_profile_insert();
create function public.offline_pending_profile_revoked() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.onboarding_status in ('verification_rejected','invitation_revoked','invitation_expired') or (new.account_status='suspended' and coalesce(public.is_investment_admin(),false)) then
   update public.offline_pending_access set state='revoked',changed_at=now() where user_id=new.user_id and state='pending';
 end if;
 return new;
end $$;
create trigger offline_pending_profile_revocation after update of account_status,onboarding_status on public.investor_profiles for each row execute function public.offline_pending_profile_revoked();
revoke all on function public.offline_pending_profile_insert(),public.offline_pending_profile_revoked() from public,anon,authenticated,service_role;

-- New common-link registration no longer depends on sample financial terms or
-- fake identity. Existing invitation and onboarding records are preserved.
create or replace function public.initialize_common_investor_application(p_user_id uuid,p_email text,p_name text,p_mobile text,p_address text,p_identity_type text,p_masked_identity text,p_reference text,p_token_hash text)
returns void language plpgsql security definer set search_path='' as $$
declare stored_email text; confirmed_at timestamptz;
begin
 select lower(email),email_confirmed_at into stored_email,confirmed_at from auth.users where id=p_user_id;
 if stored_email is null or stored_email<>lower(p_email) or confirmed_at is not null then raise exception 'Invalid unverified applicant'; end if;
 insert into public.investor_invitations(auth_user_id,recipient_email,recipient_name,invitation_token_hash,expires_at,status,created_by,self_registered)
   values(p_user_id,lower(p_email),p_name,p_token_hash,'infinity'::timestamptz,'consumed',p_user_id,true);
 insert into public.investor_profiles(user_id,investor_reference,full_name,mobile,address,identity_type,masked_identity,account_status,onboarding_status)
   values(p_user_id,p_reference,p_name,p_mobile,p_address,p_identity_type,p_masked_identity,'suspended','invited');
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
   values(p_user_id,'applicant','create_common_application','investor_profiles',p_user_id,jsonb_build_object('account_status','suspended','onboarding_status','invited','offline_record_only',true));
end $$;
revoke all on function public.initialize_common_investor_application(uuid,text,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.initialize_common_investor_application(uuid,text,text,text,text,text,text,text,text) to service_role;

-- Submission never approves an account or authorizes collecting money.
create function public.offline_applicant_can_submit() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.users u join public.investor_profiles p on p.user_id=u.id where u.id=auth.uid() and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<now()) and ((p.account_status='active' and p.onboarding_status='active') or (p.account_status='suspended' and p.onboarding_status in ('details_submitted','payment_verification_pending','correction_required') and exists(select 1 from public.offline_pending_access m where m.user_id=p.user_id and m.state='pending') and exists(select 1 from public.investor_invitations i where i.auth_user_id=p.user_id and i.self_registered=true and i.status='consumed' and i.expires_at>now()))))
$$;
revoke all on function public.offline_applicant_can_submit() from public,anon,service_role;
grant execute on function public.offline_applicant_can_submit() to authenticated;
create policy offline_historical_submission_read on public.offline_historical_submissions for select to authenticated using ((select public.is_investment_admin()) or (user_id=(select auth.uid()) and (select public.offline_applicant_can_submit())));

create function public.submit_completed_offline_transaction(p_reference text,p_amount_minor bigint,p_transaction_date date,p_key uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.offline_historical_submissions; ref text:=btrim(p_reference);
begin
 if auth.uid() is null then raise exception 'Verified applicant required'; end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ COMMITTED required'; end if;
 perform 1 from public.investor_profiles where user_id=auth.uid() for update;
 if not public.offline_applicant_can_submit() then raise exception 'Verified applicant required'; end if;
 if p_key is null or p_amount_minor is null or p_amount_minor not between 1 and 100000000000 or p_transaction_date is null or p_transaction_date>current_date or ref is null or ref !~ '^[A-Za-z0-9][A-Za-z0-9/-]{5,63}$' then raise exception 'Invalid historical transaction'; end if;
 perform pg_advisory_xact_lock(hashtextextended('offline_historical_submit:' || auth.uid()::text,0));
 if not exists(select 1 from public.offline_historical_submissions where user_id=auth.uid() and idempotency_key=p_key) and (select count(*) from public.offline_historical_submissions where user_id=auth.uid() and created_at>=now()-interval '24 hours')>=5 then raise exception 'Submission limit reached'; end if;
 insert into public.offline_historical_submissions(user_id,transaction_reference,amount_minor,transaction_date,idempotency_key) values(auth.uid(),ref,p_amount_minor,p_transaction_date,p_key) on conflict(user_id,idempotency_key) do nothing returning * into r;
 if r.id is null then select * into strict r from public.offline_historical_submissions where user_id=auth.uid() and idempotency_key=p_key; if r.transaction_reference<>ref or r.amount_minor<>p_amount_minor or r.transaction_date<>p_transaction_date then raise exception 'Idempotency conflict'; end if; return r.id; end if;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(auth.uid(),'investor','submit_completed_offline_transaction','offline_historical_submissions',r.id,to_jsonb(r)); return r.id;
end $$;

create function public.review_completed_offline_transaction(p_submission uuid,p_decision text,p_evidence_reference text,p_key uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.offline_historical_submissions; profile public.investor_profiles; old_state jsonb; profile_before jsonb; evidence text:=btrim(p_evidence_reference); investment uuid;
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'READ COMMITTED required'; end if;
 if p_submission is null or p_key is null or p_decision is null or p_decision not in ('approved','rejected') or evidence is null or length(evidence) not between 1 and 300 then raise exception 'Invalid review'; end if;
 select * into r from public.offline_historical_submissions where id=p_submission for update; if r.id is null then raise exception 'Submission unavailable'; end if;
 if r.review_key=p_key then if r.reviewed_by<>auth.uid() or r.status<>p_decision or r.review_note<>evidence then raise exception 'Idempotency conflict'; end if; return r.id; end if;
 if r.status<>'submitted' then raise exception 'Submission already reviewed'; end if; old_state:=to_jsonb(r);
 select * into profile from public.investor_profiles where user_id=r.user_id for update;
 if profile.user_id is null then raise exception 'Applicant unavailable'; end if;
 if p_decision='approved' then
   if profile.account_status='suspended' then
     if profile.onboarding_status not in ('details_submitted','payment_verification_pending','correction_required') or not exists(select 1 from public.offline_pending_access m where m.user_id=r.user_id and m.state='pending') or not exists(select 1 from public.investor_invitations i where i.auth_user_id=r.user_id and i.self_registered=true and i.status='consumed' and i.expires_at>now()) or not exists(select 1 from auth.users u where u.id=r.user_id and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<now())) then raise exception 'Pending applicant unavailable'; end if;
     profile_before:=to_jsonb(profile);
     update public.investor_profiles set account_status='active',onboarding_status='active',approved_at=now(),updated_at=now() where user_id=r.user_id returning * into profile;
     update public.offline_pending_access set state='consumed',changed_at=now() where user_id=r.user_id and state='pending';
     insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state) values(auth.uid(),'admin','approve_offline_applicant','investor_profiles',r.user_id,profile_before,to_jsonb(profile));
   end if;
   -- Existing approved-investor gate; no payment, collection or transfer.
   investment:=public.record_offline_investment(r.user_id,r.transaction_reference,r.amount_minor,r.transaction_date,evidence,p_key);
 elsif profile.account_status='suspended' and exists(select 1 from public.offline_pending_access m where m.user_id=r.user_id and m.state='pending') then
   profile_before:=to_jsonb(profile);
   update public.investor_profiles set onboarding_status='verification_rejected',updated_at=now() where user_id=r.user_id returning * into profile;
   insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state) values(auth.uid(),'admin','reject_offline_applicant','investor_profiles',r.user_id,profile_before,to_jsonb(profile));
 end if;
 update public.offline_historical_submissions set status=p_decision,reviewed_by=auth.uid(),reviewed_at=now(),review_key=p_key,review_note=evidence,investment_id=investment where id=p_submission returning * into r;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state) values(auth.uid(),'admin','review_completed_offline_transaction','offline_historical_submissions',r.id,old_state,to_jsonb(r)); return r.id;
end $$;
revoke all on function public.submit_completed_offline_transaction(text,bigint,date,uuid),public.review_completed_offline_transaction(uuid,text,text,uuid) from public,anon,service_role;
grant execute on function public.submit_completed_offline_transaction(text,bigint,date,uuid),public.review_completed_offline_transaction(uuid,text,text,uuid) to authenticated;
