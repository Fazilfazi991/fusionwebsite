-- Inert preparation only: functions are INVOKER, unexposed and inaccessible to
-- application roles. Existing production_writes_disabled triggers remain in force.
-- Activation requires a later reviewed migration and explicit financial authority.
create table production_ledger.workflow_requests (
  idempotency_key uuid primary key,
  operation text not null check (operation in ('cycle', 'profit_evidence', 'journal')),
  actor_id uuid not null references auth.users(id) on delete restrict,
  payload jsonb not null,
  result_id uuid not null,
  created_at timestamptz not null default now()
);
create table production_ledger.workflow_audit (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete restrict,
  operation text not null check (operation in ('cycle', 'profit_evidence', 'journal')),
  result_id uuid not null,
  request_key uuid not null unique references production_ledger.workflow_requests(idempotency_key),
  created_at timestamptz not null default now()
);
alter table production_ledger.workflow_requests enable row level security;
alter table production_ledger.workflow_audit enable row level security;
revoke all on production_ledger.workflow_requests, production_ledger.workflow_audit from public, anon, authenticated, service_role;
create trigger production_writes_disabled before insert on production_ledger.workflow_requests for each row execute function production_ledger.writes_disabled();
create trigger production_writes_disabled before insert on production_ledger.workflow_audit for each row execute function production_ledger.writes_disabled();
create trigger production_records_immutable before update or delete on production_ledger.workflow_requests for each row execute function production_ledger.reject_mutation();
create trigger production_records_immutable before update or delete on production_ledger.workflow_audit for each row execute function production_ledger.reject_mutation();

-- Actor identity must come from the verified server session, never caller input.
-- This check does not grant access: schema/table/function privileges remain revoked.
create function production_ledger.require_admin() returns uuid
language plpgsql stable security invoker set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or not coalesce(public.is_investment_admin(), false) then
    raise exception 'Administrator access required';
  end if;
  return actor;
end $$;

-- Each key identifies one operation, actor and complete canonical payload. A
-- conflicting retry cannot silently return another record. Its insert shares the
-- caller transaction with the record, entries and immutable audit event.
create function production_ledger.claim_request(p_key uuid, p_operation text, p_actor uuid, p_payload jsonb, p_result uuid)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare existing production_ledger.workflow_requests; inserted integer;
begin
  if p_key is null or p_actor is null or p_payload is null or p_result is null then raise exception 'Invalid request'; end if;
  insert into production_ledger.workflow_requests(idempotency_key,operation,actor_id,payload,result_id)
    values(p_key,p_operation,p_actor,p_payload,p_result) on conflict (idempotency_key) do nothing;
  get diagnostics inserted = row_count;
  if inserted = 1 then return null; end if;
  select * into strict existing from production_ledger.workflow_requests where idempotency_key=p_key;
  if existing.operation <> p_operation or existing.actor_id <> p_actor or existing.payload <> p_payload then
    raise exception 'Idempotency key conflicts with an existing request';
  end if;
  return existing.result_id;
end $$;

create function production_ledger.prepare_cycle(p_key uuid, p_investor uuid, p_principal_minor bigint, p_started_at timestamptz, p_evidence_reference text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare actor uuid := production_ledger.require_admin(); new_id uuid := gen_random_uuid(); prior uuid; ref text := btrim(p_evidence_reference); payload jsonb;
begin
  if p_investor is null or p_principal_minor is null or p_principal_minor < 100000 or p_started_at is null or ref is null or length(ref) not between 1 and 500 then raise exception 'Invalid cycle details'; end if;
  payload := jsonb_build_object('investor',p_investor,'principal_minor',p_principal_minor,'started_at',extract(epoch from p_started_at),'evidence_reference',ref);
  prior := production_ledger.claim_request(p_key,'cycle',actor,payload,new_id);
  if prior is not null then return prior; end if;
  insert into production_ledger.investment_cycles(id,investor_id,principal_minor,started_at,matures_at)
    values(new_id,p_investor,p_principal_minor,p_started_at,p_started_at + interval '720 hours');
  insert into production_ledger.workflow_audit(actor_id,operation,result_id,request_key) values(actor,'cycle',new_id,p_key);
  return new_id;
end $$;

-- Records an administrator's attestation of a verified pool-level figure only.
-- Overlapping periods and repeated evidence references are NOT deduplicated and
-- must be reconciled before any future allocation is designed or enabled.
-- No allocation, individual profit, balance, settlement or transfer is derived.
create function production_ledger.record_verified_profit(p_key uuid, p_start timestamptz, p_end timestamptz, p_profit_minor bigint, p_evidence_reference text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare actor uuid := production_ledger.require_admin(); new_id uuid := gen_random_uuid(); prior uuid; ref text := btrim(p_evidence_reference); payload jsonb;
begin
  if p_start is null or p_end is null or p_end <= p_start or p_end > now() or p_profit_minor is null or p_profit_minor < 0 or ref is null or length(ref) not between 1 and 500 then raise exception 'Invalid verified profit evidence'; end if;
  payload := jsonb_build_object('period_start',extract(epoch from p_start),'period_end',extract(epoch from p_end),'profit_minor',p_profit_minor,'evidence_reference',ref);
  prior := production_ledger.claim_request(p_key,'profit_evidence',actor,payload,new_id);
  if prior is not null then return prior; end if;
  insert into production_ledger.verified_profit_evidence(id,period_start,period_end,distributable_net_profit_minor,evidence_reference,verified_by,verified_at)
    values(new_id,p_start,p_end,p_profit_minor,ref,actor,now());
  insert into production_ledger.workflow_audit(actor_id,operation,result_id,request_key) values(actor,'profit_evidence',new_id,p_key);
  return new_id;
end $$;

-- Raw INR signed entries must reference existing accounts. The core migration's
-- deferred constraint independently requires balanced entries across accounts.
create function production_ledger.post_journal(p_key uuid, p_evidence_reference text, p_entries jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare actor uuid := production_ledger.require_admin(); new_id uuid := gen_random_uuid(); prior uuid; item jsonb; ref text := btrim(p_evidence_reference); payload jsonb;
begin
  if ref is null or length(ref) not between 1 and 500 or p_entries is null or jsonb_typeof(p_entries) <> 'array' then raise exception 'Invalid journal details'; end if;
  if jsonb_array_length(p_entries) not between 2 and 100 then raise exception 'Invalid journal details'; end if;
  for item in select value from jsonb_array_elements(p_entries) loop
    if jsonb_typeof(item) <> 'object' or not (item ? 'account_id' and item ? 'amount_minor') or (select count(*) from jsonb_object_keys(item)) <> 2 or coalesce(item->>'account_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or coalesce(item->>'amount_minor','') !~ '^-?[0-9]{1,18}$' then raise exception 'Invalid journal entry'; end if;
  end loop;
  payload := jsonb_build_object('evidence_reference',ref,'entries',p_entries);
  prior := production_ledger.claim_request(p_key,'journal',actor,payload,new_id);
  if prior is not null then return prior; end if;
  insert into production_ledger.journals(id,idempotency_key,evidence_reference,created_by) values(new_id,p_key,ref,actor);
  insert into production_ledger.journal_entries(journal_id,account_id,amount_minor)
    select new_id,(value->>'account_id')::uuid,(value->>'amount_minor')::bigint from jsonb_array_elements(p_entries);
  insert into production_ledger.workflow_audit(actor_id,operation,result_id,request_key) values(actor,'journal',new_id,p_key);
  return new_id;
end $$;

revoke all on all functions in schema production_ledger from public, anon, authenticated, service_role;
