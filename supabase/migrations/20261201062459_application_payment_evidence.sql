-- Preserve historic dates; new applications await administrator reconciliation.
alter table public.offline_applications alter column transaction_date drop not null;
alter table public.offline_applications add column screenshot_path text check(screenshot_path is null or screenshot_path ~ '^application-evidence/[0-9a-f-]{36}\.png$');
revoke insert(transaction_date) on public.offline_applications from service_role;
grant insert(screenshot_path) on public.offline_applications to service_role;
drop function public.claim_offline_application(uuid,text,text,boolean,uuid);
create function public.claim_offline_application(p_id uuid,p_decision text,p_evidence text,p_synthetic boolean,p_claim uuid,p_transaction_date date) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.offline_applications;
begin
 if public.investor_password_change_required() then raise exception 'Change your temporary password before continuing'; end if;
 if auth.uid() is null or not coalesce(public.is_investment_admin(),false) then raise exception 'Administrator access required'; end if;
 if p_claim is null or p_evidence is null or length(btrim(p_evidence)) not between 1 and 300 or p_decision is null or p_decision not in ('approved','rejected') or p_synthetic is null then raise exception 'Invalid review'; end if;
 if p_decision='approved' and (p_transaction_date is null or p_transaction_date>current_date) then raise exception 'Confirm the actual payment date before approval'; end if;
 select * into r from public.offline_applications where id=p_id for update;
 if r.id is null or r.status in ('approved','rejected') or (r.status='provisioning' and r.claim_until>now()) then raise exception 'Application already reviewed or being processed'; end if;
 if p_decision='rejected' and r.status='provisioning' then raise exception 'Finish the existing approval first'; end if;
 update public.offline_applications set status=case when p_decision='approved' then 'provisioning' else 'rejected' end,
 auth_user_id=case when p_decision='approved' then coalesce(auth_user_id,gen_random_uuid()) else null end,
 claim_token=p_claim,claim_until=now()+interval '2 minutes',reviewed_by=auth.uid(),evidence_reference=btrim(p_evidence),synthetic=p_synthetic,reviewed_at=now()
,transaction_date=case when p_decision='approved' then p_transaction_date else transaction_date end
 where id=p_id returning * into r;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state) values(auth.uid(),'admin','review_offline_application','offline_applications',r.id,jsonb_build_object('status',r.status,'synthetic',r.synthetic,'confirmed_payment_date',r.transaction_date));
 return to_jsonb(r);
end $$;
revoke all on function public.claim_offline_application(uuid,text,text,boolean,uuid,date) from public,anon,service_role;
grant execute on function public.claim_offline_application(uuid,text,text,boolean,uuid,date) to authenticated;


-- Permit staged limiting before multipart parsing and after reading the email.
create or replace function public.consume_investor_registration_limit(p_buckets text[])
returns boolean language plpgsql security definer set search_path = '' as $$
declare bucket_key text; count_now integer; limit_now integer; allowed boolean := true;
begin
  if p_buckets is null or cardinality(p_buckets) not between 1 and 3 then raise exception 'Invalid limit buckets'; end if;
  foreach bucket_key in array p_buckets loop
    if bucket_key !~ '^(global|ip|email):[a-f0-9]{64}$' then raise exception 'Invalid limit bucket'; end if;
    limit_now := case when bucket_key like 'global:%' then 60 when bucket_key like 'ip:%' then 10 else 3 end;
    insert into public.investor_registration_limits as limits(bucket, window_started_at, attempts)
    values(bucket_key, now(), 1)
    on conflict(bucket) do update set
      window_started_at = case when limits.window_started_at < now() - interval '15 minutes' then now() else limits.window_started_at end,
      attempts = case when limits.window_started_at < now() - interval '15 minutes' then 1 else limits.attempts + 1 end
    returning attempts into count_now;
    if count_now > limit_now then allowed := false; end if;
  end loop;
  return allowed;
end; $$;
revoke all on function public.consume_investor_registration_limit(text[]) from public, anon, authenticated;
grant execute on function public.consume_investor_registration_limit(text[]) to service_role;

