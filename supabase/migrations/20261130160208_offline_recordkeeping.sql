-- Existing, independently verified offline records only. No payments or transfers.
create table public.offline_investments (
 id uuid primary key default gen_random_uuid(), investor_id uuid not null references auth.users(id),
 reference text not null check (length(btrim(reference)) between 1 and 80), principal_minor bigint not null check(principal_minor between 1 and 100000000000),
 start_date date not null check(start_date <= current_date), maturity_date date generated always as (start_date + 30) stored,
 evidence_reference text not null check(length(btrim(evidence_reference)) between 1 and 300),
 created_by uuid not null references auth.users(id), idempotency_key uuid not null unique, created_at timestamptz not null default now()
);
create unique index offline_investment_reference_unique on public.offline_investments(upper(reference));
create table public.offline_investment_events (
 id uuid primary key default gen_random_uuid(), investment_id uuid not null references public.offline_investments(id),
 kind text not null check(kind in ('confirmed_profit','offline_settlement')), amount_minor bigint not null check(amount_minor between 1 and 100000000000),
 event_date date not null check(event_date <= current_date), evidence_reference text not null check(length(btrim(evidence_reference)) between 1 and 300),
 created_by uuid not null references auth.users(id), idempotency_key uuid not null unique, created_at timestamptz not null default now()
);
create table public.offline_investment_requests (
 id uuid primary key default gen_random_uuid(), investment_id uuid not null references public.offline_investments(id),
 user_id uuid not null references auth.users(id), kind text not null check(kind in ('withdrawal','reinvestment')),
 amount_minor bigint not null check(amount_minor between 1 and 100000000000), status text not null default 'requested' check(status in ('requested','approved','rejected')),
 idempotency_key uuid not null, review_key uuid unique, reviewed_by uuid references auth.users(id), review_note text,
 created_at timestamptz not null default now(), reviewed_at timestamptz, unique(user_id,idempotency_key)
);
create index offline_investments_owner_idx on public.offline_investments(investor_id,created_at desc);
create index offline_events_investment_idx on public.offline_investment_events(investment_id,created_at desc);
create index offline_requests_owner_idx on public.offline_investment_requests(user_id,created_at desc);
alter table public.offline_investments enable row level security;
alter table public.offline_investment_events enable row level security;
alter table public.offline_investment_requests enable row level security;
revoke all on public.offline_investments,public.offline_investment_events,public.offline_investment_requests from public,anon,authenticated,service_role;
grant select(id,reference,investor_id,principal_minor,start_date,maturity_date,created_at) on public.offline_investments to authenticated;
grant select(id,investment_id,kind,amount_minor,event_date,created_at) on public.offline_investment_events to authenticated;
grant select(id,investment_id,user_id,kind,amount_minor,status,created_at) on public.offline_investment_requests to authenticated;
create function public.offline_investor_is_active() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from auth.users u join public.investor_profiles p on p.user_id=u.id where u.id=auth.uid() and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<now()) and p.account_status='active' and p.onboarding_status='active')
$$;
revoke all on function public.offline_investor_is_active() from public,anon,service_role;
grant execute on function public.offline_investor_is_active() to authenticated;
create policy offline_investments_read on public.offline_investments for select to authenticated using ((select public.is_investment_admin()) or (investor_id=(select auth.uid()) and (select public.offline_investor_is_active())));
create policy offline_events_read on public.offline_investment_events for select to authenticated using ((select public.is_investment_admin()) or exists(select 1 from public.offline_investments i where i.id=investment_id and i.investor_id=(select auth.uid())));
create policy offline_requests_read on public.offline_investment_requests for select to authenticated using ((select public.is_investment_admin()) or (user_id=(select auth.uid()) and (select public.offline_investor_is_active())));
create function public.offline_record_immutable() returns trigger language plpgsql set search_path='' as $$ begin raise exception 'Offline records are immutable'; end $$;
revoke all on function public.offline_record_immutable() from public,anon,authenticated,service_role;
create trigger offline_investments_immutable before update or delete on public.offline_investments for each row execute function public.offline_record_immutable();
create trigger offline_events_immutable before update or delete on public.offline_investment_events for each row execute function public.offline_record_immutable();
create function public.record_offline_investment(p_investor uuid,p_reference text,p_amount_minor bigint,p_start_date date,p_evidence_reference text,p_key uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.offline_investments; v_ref text:=btrim(p_reference); v_ev text:=btrim(p_evidence_reference);
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 if p_key is null or p_investor is null or p_amount_minor is null or p_amount_minor <= 0 or p_start_date is null or p_start_date > current_date or v_ref is null or length(v_ref) not between 1 and 80 or v_ev is null or length(v_ev) not between 1 and 300 then raise exception 'Invalid record'; end if;
 if not exists(select 1 from public.investor_profiles p join auth.users u on u.id=p.user_id where p.user_id=p_investor and p.account_status='active' and p.onboarding_status='active' and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<now())) then raise exception 'Approved active investor required'; end if;
 insert into public.offline_investments(investor_id,reference,principal_minor,start_date,evidence_reference,created_by,idempotency_key) values(p_investor,v_ref,p_amount_minor,p_start_date,v_ev,auth.uid(),p_key) on conflict(idempotency_key) do nothing returning * into r;
 if r.id is null then select * into strict r from public.offline_investments where idempotency_key=p_key; if r.created_by<>auth.uid() or r.investor_id<>p_investor or r.reference<>v_ref or r.principal_minor<>p_amount_minor or r.start_date<>p_start_date or r.evidence_reference<>v_ev then raise exception 'Idempotency conflict'; end if; return r.id; end if;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(auth.uid(),'admin','record_offline_investment','offline_investments',r.id,to_jsonb(r)); return r.id;
end $$;
create function public.record_offline_investment_event(p_investment uuid,p_kind text,p_amount_minor bigint,p_event_date date,p_evidence_reference text,p_key uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.offline_investment_events; v_ev text:=btrim(p_evidence_reference); start_day date;
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 if p_key is null or p_investment is null or p_kind is null or p_kind not in ('confirmed_profit','offline_settlement') or p_amount_minor is null or p_amount_minor<=0 or p_event_date is null or p_event_date>current_date or v_ev is null or length(v_ev) not between 1 and 300 then raise exception 'Invalid record'; end if;
 select start_date into start_day from public.offline_investments where id=p_investment; if start_day is null or p_event_date<start_day then raise exception 'Invalid event date'; end if;
 insert into public.offline_investment_events(investment_id,kind,amount_minor,event_date,evidence_reference,created_by,idempotency_key) values(p_investment,p_kind,p_amount_minor,p_event_date,v_ev,auth.uid(),p_key) on conflict(idempotency_key) do nothing returning * into r;
 if r.id is null then select * into strict r from public.offline_investment_events where idempotency_key=p_key; if r.created_by<>auth.uid() or r.investment_id<>p_investment or r.kind<>p_kind or r.amount_minor<>p_amount_minor or r.event_date<>p_event_date or r.evidence_reference<>v_ev then raise exception 'Idempotency conflict'; end if; return r.id; end if;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(auth.uid(),'admin','record_offline_investment_event','offline_investment_events',r.id,to_jsonb(r)); return r.id;
end $$;
create function public.request_offline_investment_action(p_investment uuid,p_kind text,p_amount_minor bigint,p_key uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.offline_investment_requests;
begin
 if auth.uid() is null or p_key is null or p_kind is null or p_kind not in ('withdrawal','reinvestment') or p_amount_minor is null or p_amount_minor<=0 then raise exception 'Invalid request'; end if;
 if not public.offline_investor_is_active() or not exists(select 1 from public.offline_investments i where i.id=p_investment and i.investor_id=auth.uid()) then raise exception 'Investor record unavailable'; end if;
 insert into public.offline_investment_requests(investment_id,user_id,kind,amount_minor,idempotency_key) values(p_investment,auth.uid(),p_kind,p_amount_minor,p_key) on conflict(user_id,idempotency_key) do nothing returning * into r;
 if r.id is null then select * into strict r from public.offline_investment_requests where user_id=auth.uid() and idempotency_key=p_key; if r.investment_id<>p_investment or r.kind<>p_kind or r.amount_minor<>p_amount_minor then raise exception 'Idempotency conflict'; end if; return r.id; end if;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(auth.uid(),'investor','request_offline_investment_action','offline_investment_requests',r.id,to_jsonb(r)); return r.id;
end $$;
create function public.review_offline_investment_action(p_request uuid,p_decision text,p_note text,p_key uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.offline_investment_requests; old_state jsonb; v_note text:=btrim(p_note);
begin
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'READ COMMITTED required'; end if;
 if p_request is null or p_key is null or p_decision is null or p_decision not in ('approved','rejected') or v_note is null or length(v_note) not between 1 and 1000 then raise exception 'Invalid review'; end if;
 select * into r from public.offline_investment_requests where id=p_request for update; if r.id is null then raise exception 'Request unavailable'; end if;
 if r.review_key=p_key then if r.reviewed_by<>auth.uid() or r.status<>p_decision or r.review_note<>v_note then raise exception 'Idempotency conflict'; end if; return r.id; end if;
 if r.status<>'requested' then raise exception 'Request already reviewed'; end if; old_state:=to_jsonb(r);
 update public.offline_investment_requests set status=p_decision,review_key=p_key,reviewed_by=auth.uid(),review_note=v_note,reviewed_at=now() where id=p_request returning * into r;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state) values(auth.uid(),'admin','review_offline_investment_action','offline_investment_requests',r.id,old_state,to_jsonb(r)); return r.id;
end $$;
revoke all on function public.record_offline_investment(uuid,text,bigint,date,text,uuid),public.record_offline_investment_event(uuid,text,bigint,date,text,uuid),public.request_offline_investment_action(uuid,text,bigint,uuid),public.review_offline_investment_action(uuid,text,text,uuid) from public,anon,service_role;
grant execute on function public.record_offline_investment(uuid,text,bigint,date,text,uuid),public.record_offline_investment_event(uuid,text,bigint,date,text,uuid),public.request_offline_investment_action(uuid,text,bigint,uuid),public.review_offline_investment_action(uuid,text,text,uuid) to authenticated;
