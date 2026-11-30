// Run with: node scripts/investment/production-ledger.test.cjs
// Creates and stops its own disposable PostgreSQL container; never connects to Supabase.
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

function docker(args, input) {
  const r = spawnSync('docker', args, { input, encoding: 'utf8', timeout: 45000 });
  if (r.error || r.status !== 0) throw new Error(`Docker command failed: ${r.stderr || r.error?.message || r.status}`);
  return r.stdout.trim();
}
let container;
try {
  container = docker(['run', '--rm', '-d', '--network', 'none', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17']);
  if (!/^[a-f0-9]{64}$/.test(container)) throw new Error('Unexpected disposable container ID');
  let ready = false;
  for (let i = 0; i < 30; i++) {
    const r = spawnSync('docker', ['exec', container, 'pg_isready', '-U', 'postgres'], { encoding: 'utf8' });
    if (r.status === 0) { ready = true; break; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  }
  if (!ready) throw new Error('Disposable PostgreSQL did not start');
  const sql = text => docker(['exec', '-i', container, 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'], text);
  sql(`create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key);`);
  sql(readFileSync(join(__dirname, '../../supabase/migrations/20261130120005_isolated_production_ledger_core.sql'), 'utf8'));
  sql(`
    do $$ begin
      if has_schema_privilege('anon', 'production_ledger', 'usage') or
         has_schema_privilege('authenticated', 'production_ledger', 'usage') or
         has_schema_privilege('service_role', 'production_ledger', 'usage') then raise exception 'Application role has schema access'; end if;
      begin insert into production_ledger.accounts(account_code) values('disabled'); raise exception 'Write guard failed';
      exception when raise_exception then if sqlerrm not like 'Production ledger is disabled%' then raise; end if; end;
    end $$;
    -- Test only: this database exists solely in the fresh network-isolated container.
    alter table production_ledger.accounts disable trigger production_writes_disabled;
    alter table production_ledger.investment_cycles disable trigger production_writes_disabled;
    alter table production_ledger.journals disable trigger production_writes_disabled;
    alter table production_ledger.journal_entries disable trigger production_writes_disabled;
    insert into auth.users(id) values ('00000000-0000-0000-0000-000000000001');
    insert into production_ledger.accounts(id,account_code) values
      ('00000000-0000-0000-0000-000000000011','a'),('00000000-0000-0000-0000-000000000012','b');
    insert into production_ledger.investment_cycles(investor_id,principal_minor,started_at,matures_at)
      values('00000000-0000-0000-0000-000000000001',100000,'2026-01-01T00:00:00Z','2026-01-31T00:00:00Z');
    do $$ begin
      begin insert into production_ledger.investment_cycles(investor_id,principal_minor,started_at,matures_at)
        values('00000000-0000-0000-0000-000000000001',100000,'2026-01-01T00:00:00Z','2026-01-30T00:00:00Z');
        raise exception 'Invalid cycle accepted'; exception when check_violation then null; end;
      begin insert into production_ledger.accounts(account_code,currency) values('bad','USD');
        raise exception 'Invalid currency accepted'; exception when check_violation then null; end;
      begin insert into production_ledger.investment_cycles(investor_id,principal_minor,started_at,matures_at,profit_share_numerator)
        values('00000000-0000-0000-0000-000000000001',100000,'2026-01-01T00:00:00Z','2026-01-31T00:00:00Z',2);
        raise exception 'Unapproved profit share accepted'; exception when check_violation then null; end;
      begin
        insert into production_ledger.journals(id,idempotency_key,evidence_reference,created_by)
          values('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000031','test','00000000-0000-0000-0000-000000000001');
        set constraints all immediate;
        raise exception 'Empty journal accepted';
      exception when raise_exception then if sqlerrm not like 'Journal must contain balanced%' then raise; end if; end;
    end $$;
    begin;
      insert into production_ledger.journals(id,idempotency_key,evidence_reference,created_by)
        values('00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000032','test','00000000-0000-0000-0000-000000000001');
      insert into production_ledger.journal_entries(journal_id,account_id,amount_minor) values
        ('00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000011',100),
        ('00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000012',-100);
    commit;
    do $$ begin
      begin insert into production_ledger.journal_entries(journal_id,account_id,amount_minor)
        values('00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000011',1);
        raise exception 'Posted journal accepted an entry';
      exception when raise_exception then if sqlerrm not like 'Entries can only%' then raise; end if; end;
      begin update production_ledger.journal_entries set amount_minor=1 where journal_id='00000000-0000-0000-0000-000000000022';
        raise exception 'Immutable entry was changed';
      exception when raise_exception then if sqlerrm not like 'Production ledger records are immutable%' then raise; end if; end;
    end $$;
  `);
  function rejects(statement, message) {
    const r = spawnSync('docker', ['exec', '-i', container, 'psql', '-X', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'], { input: statement, encoding: 'utf8', timeout: 45000 });
    if (r.status === 0 || !r.stderr.includes(message)) throw new Error(`Expected rejection: ${message}`);
  }
  const header = `begin; insert into production_ledger.journals(id,idempotency_key,evidence_reference,created_by)
    values('00000000-0000-0000-0000-000000000023','00000000-0000-0000-0000-000000000033','test','00000000-0000-0000-0000-000000000001');`;
  rejects(`${header} insert into production_ledger.journal_entries(journal_id,account_id,amount_minor) values
    ('00000000-0000-0000-0000-000000000023','00000000-0000-0000-0000-000000000011',100),
    ('00000000-0000-0000-0000-000000000023','00000000-0000-0000-0000-000000000012',-99); commit;`, 'Journal must contain balanced');
  rejects(`${header} insert into production_ledger.journal_entries(journal_id,account_id,amount_minor) values
    ('00000000-0000-0000-0000-000000000023','00000000-0000-0000-0000-000000000011',100),
    ('00000000-0000-0000-0000-000000000023','00000000-0000-0000-0000-000000000011',-100); commit;`, 'Journal must contain balanced');
  rejects(`insert into production_ledger.journals(idempotency_key,evidence_reference,created_by)
    values('00000000-0000-0000-0000-000000000032','test','00000000-0000-0000-0000-000000000001');`, 'duplicate key value');
  console.log('PASS: production ledger is locked; isolation, 30-day term, journal balance and immutability checks passed.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (container && /^[a-f0-9]{64}$/.test(container)) {
    try { docker(['stop', '-t', '1', container]); } catch (error) { console.error(`Could not stop disposable container: ${error.message}`); process.exitCode = 1; }
  }
}
