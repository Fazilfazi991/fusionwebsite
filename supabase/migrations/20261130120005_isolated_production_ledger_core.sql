-- Preparation only. This schema is deliberately unreachable by application roles,
-- and its write guard has no runtime switch. Enabling any financial activity needs
-- a separately reviewed migration and approved business/settlement rules.
create schema if not exists production_ledger;
revoke all on schema production_ledger from public, anon, authenticated, service_role;

-- The 1/5 contractual share refers to actual verified distributable net profit
-- and remains subject to the approved allocation rules. It is not an automatic
-- entitlement to 20% of an entire pool. This schema calculates no individual
-- profit, payable amount, available balance or settlement.
create table production_ledger.investment_cycles (
  id uuid primary key default gen_random_uuid(),
  investor_id uuid not null references auth.users(id) on delete restrict,
  principal_minor bigint not null check (principal_minor > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  started_at timestamptz not null,
  matures_at timestamptz not null check (matures_at = started_at + interval '720 hours'),
  profit_share_numerator integer not null default 1 check (profit_share_numerator = 1),
  profit_share_denominator integer not null default 5 check (profit_share_denominator = 5),
  created_at timestamptz not null default now()
);

-- This is verified accounting evidence, not an investor allocation or payment.
-- The allocation base, rounding, loss treatment and settlement remain undecided.
create table production_ledger.verified_profit_evidence (
  id uuid primary key default gen_random_uuid(),
  period_start timestamptz not null,
  period_end timestamptz not null check (period_end > period_start),
  distributable_net_profit_minor bigint not null check (distributable_net_profit_minor >= 0),
  currency text not null default 'INR' check (currency = 'INR'),
  evidence_reference text not null check (length(trim(evidence_reference)) between 1 and 500),
  verified_by uuid not null references auth.users(id) on delete restrict,
  verified_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table production_ledger.accounts (
  id uuid primary key default gen_random_uuid(),
  account_code text not null unique check (length(trim(account_code)) between 1 and 100),
  currency text not null default 'INR' check (currency = 'INR'),
  created_at timestamptz not null default now()
);

create table production_ledger.journals (
  id uuid primary key default gen_random_uuid(),
  idempotency_key uuid not null unique,
  evidence_reference text not null check (length(trim(evidence_reference)) between 1 and 500),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_transaction xid8 not null default pg_current_xact_id(),
  created_at timestamptz not null default now()
);

create table production_ledger.journal_entries (
  id uuid primary key default gen_random_uuid(),
  journal_id uuid not null references production_ledger.journals(id) on delete restrict,
  account_id uuid not null references production_ledger.accounts(id) on delete restrict,
  -- Signed minor units; sum per journal must equal zero. No inferred account types.
  amount_minor bigint not null check (amount_minor <> 0),
  created_at timestamptz not null default now()
);
create index production_journal_entries_journal_idx on production_ledger.journal_entries(journal_id);
create index production_journal_entries_account_idx on production_ledger.journal_entries(account_id, created_at);

create function production_ledger.writes_disabled() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Production ledger is disabled pending approval and a separate reviewed activation';
end $$;

create function production_ledger.reject_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Production ledger records are immutable; use a reviewed correction workflow';
end $$;

create function production_ledger.require_current_transaction() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.created_transaction <> pg_current_xact_id() then
    raise exception 'Journal must be created in the current transaction';
  end if;
  return new;
end $$;
create trigger require_current_transaction before insert on production_ledger.journals
for each row execute function production_ledger.require_current_transaction();

-- Entries must be written in the same transaction as the journal. A committed
-- journal cannot be expanded later, even with another balanced pair of entries.
create function production_ledger.require_new_journal() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from production_ledger.journals j
                 where j.id = new.journal_id and j.created_transaction = pg_current_xact_id()
                   and j.xmin = ((pg_current_xact_id()::text::numeric % 4294967296)::bigint::text)::xid) then
    raise exception 'Entries can only be added when the journal is created';
  end if;
  return new;
end $$;
create trigger require_new_journal before insert on production_ledger.journal_entries
for each row execute function production_ledger.require_new_journal();

-- A deferred constraint checks a whole journal atomically at transaction end;
-- numeric sum prevents bigint overflow. It rejects empty, one-sided or unbalanced journals.
create function production_ledger.check_journal_balance() returns trigger
language plpgsql set search_path = '' as $$
declare journal_uuid uuid; entry_count bigint; account_count bigint; net numeric;
begin
  if tg_table_name = 'journals' then journal_uuid := new.id; else journal_uuid := new.journal_id; end if;
  select count(*), count(distinct account_id), coalesce(sum(amount_minor::numeric), 0) into entry_count, account_count, net
    from production_ledger.journal_entries where journal_id = journal_uuid;
  if entry_count < 2 or account_count < 2 or net <> 0 then raise exception 'Journal must contain balanced entries across at least two accounts'; end if;
  return null;
end $$;

create constraint trigger check_new_journal_balance after insert on production_ledger.journals
deferrable initially deferred for each row execute function production_ledger.check_journal_balance();
create constraint trigger check_new_entry_balance after insert on production_ledger.journal_entries
deferrable initially deferred for each row execute function production_ledger.check_journal_balance();

do $$
declare relation_name text;
begin
  foreach relation_name in array array['investment_cycles','verified_profit_evidence','accounts','journals','journal_entries'] loop
    execute format('alter table production_ledger.%I enable row level security', relation_name);
    execute format('revoke all on table production_ledger.%I from public, anon, authenticated, service_role', relation_name);
    execute format('create trigger production_writes_disabled before insert on production_ledger.%I for each row execute function production_ledger.writes_disabled()', relation_name);
    execute format('create trigger production_records_immutable before update or delete on production_ledger.%I for each row execute function production_ledger.reject_mutation()', relation_name);
  end loop;
end $$;
revoke all on all functions in schema production_ledger from public, anon, authenticated, service_role;
