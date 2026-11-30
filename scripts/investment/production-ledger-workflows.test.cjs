// Run: node scripts/investment/production-ledger-workflows.test.cjs
// A fresh, network-isolated disposable PostgreSQL container is the only target.
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
function docker(args, input) {
  const r = spawnSync('docker', args, { input, encoding: 'utf8', timeout: 45000 });
  if (r.error || r.status !== 0) throw new Error(`Docker failed: ${r.stderr || r.error?.message || r.status}`);
  return r.stdout.trim();
}
let container;
try {
  container = docker(['run','--rm','-d','--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17']);
  if (!/^[a-f0-9]{64}$/.test(container)) throw new Error('Invalid disposable container identifier');
  let ready = false;
  for (let n=0;n<30;n++) {
    if (spawnSync('docker',['exec',container,'pg_isready','-U','postgres'],{encoding:'utf8'}).status===0) { ready=true; break; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1000);
  }
  if (!ready) throw new Error('Disposable database did not start');
  const sql = text => docker(['exec','-i',container,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-q'],text);
  sql(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create function public.is_investment_admin() returns boolean language sql stable as $$ select coalesce(current_setting('test.admin',true),'')='true' $$;
    insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002'),('00000000-0000-0000-0000-000000000003');`);
  for (const file of ['20261130120005_isolated_production_ledger_core.sql','20261130120808_production_ledger_workflows.sql']) sql(readFileSync(join(__dirname,'../../supabase/migrations',file),'utf8'));
  sql(`do $$ begin
    if has_schema_privilege('authenticated','production_ledger','usage') or has_schema_privilege('service_role','production_ledger','usage') or has_function_privilege('authenticated','production_ledger.prepare_cycle(uuid,uuid,bigint,timestamp with time zone,text)','execute') then raise exception 'Application role access enabled'; end if;
    begin perform production_ledger.prepare_cycle('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003',100000,'2024-01-01Z','synthetic'); raise exception 'Anonymous accepted'; exception when raise_exception then if sqlerrm <> 'Administrator access required' then raise; end if; end;
    perform set_config('test.uid','00000000-0000-0000-0000-000000000001',true);
    perform set_config('test.admin','true',true);
    begin perform production_ledger.prepare_cycle('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003',100000,'2024-01-01Z','synthetic'); raise exception 'Write lock failed'; exception when raise_exception then if sqlerrm not like 'Production ledger is disabled%' then raise; end if; end;
  end $$;
  -- Scratch-only: this fresh container has no network or persistent volume.
  do $$ declare n text; begin foreach n in array array['workflow_requests','workflow_audit','investment_cycles','verified_profit_evidence','accounts','journals','journal_entries'] loop execute format('alter table production_ledger.%I disable trigger production_writes_disabled',n); end loop; end $$;
  insert into production_ledger.accounts(id,account_code) values ('00000000-0000-0000-0000-000000000011','a'),('00000000-0000-0000-0000-000000000012','b');
  select set_config('test.uid','00000000-0000-0000-0000-000000000001',false), set_config('test.admin','true',false);
  do $$ declare x uuid; y uuid; begin
    x := production_ledger.prepare_cycle('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003',100000,'2024-01-01Z','synthetic');
    y := production_ledger.prepare_cycle('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003',100000,'2024-01-01Z','synthetic');
    if x <> y or (select count(*) from production_ledger.investment_cycles)<>1 or (select count(*) from production_ledger.workflow_audit where operation='cycle')<>1 then raise exception 'Cycle idempotency failed'; end if;
    if not exists(select 1 from production_ledger.investment_cycles where id=x and matures_at=started_at+interval '720 hours' and profit_share_numerator=1 and profit_share_denominator=5) then raise exception 'Confirmed terms missing'; end if;
    begin perform production_ledger.prepare_cycle('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003',100001,'2024-01-01Z','synthetic'); raise exception 'Conflicting retry accepted'; exception when raise_exception then if sqlerrm not like 'Idempotency key conflicts%' then raise; end if; end;
    perform set_config('test.uid','00000000-0000-0000-0000-000000000002',true);
    begin perform production_ledger.prepare_cycle('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003',100000,'2024-01-01Z','synthetic'); raise exception 'Other actor accepted'; exception when raise_exception then if sqlerrm not like 'Idempotency key conflicts%' then raise; end if; end;
    perform set_config('test.admin','false',true);
    begin perform production_ledger.record_verified_profit('10000000-0000-0000-0000-000000000002','2024-01-01Z','2024-01-31Z',50000,'synthetic'); raise exception 'Non-admin accepted'; exception when raise_exception then if sqlerrm <> 'Administrator access required' then raise; end if; end;
  end $$;
  do $$ declare x uuid; y uuid; begin
    x:=production_ledger.record_verified_profit('10000000-0000-0000-0000-000000000002','2024-01-01Z','2024-01-31Z',50000,'synthetic');
    y:=production_ledger.record_verified_profit('10000000-0000-0000-0000-000000000002','2024-01-01Z','2024-01-31Z',50000,'synthetic');
    if x<>y or (select count(*) from production_ledger.verified_profit_evidence)<>1 or (select count(*) from production_ledger.workflow_audit where operation='profit_evidence')<>1 then raise exception 'Profit idempotency failed'; end if;
    begin perform production_ledger.record_verified_profit('10000000-0000-0000-0000-000000000003','2024-01-01Z',now()+interval '1 day',50000,'synthetic'); raise exception 'Future profit accepted'; exception when raise_exception then if sqlerrm <> 'Invalid verified profit evidence' then raise; end if; end;
  end $$;
  begin;
  select production_ledger.post_journal('10000000-0000-0000-0000-000000000004','synthetic','[{"account_id":"00000000-0000-0000-0000-000000000011","amount_minor":100},{"account_id":"00000000-0000-0000-0000-000000000012","amount_minor":-100}]');
  commit;
  do $$ declare x uuid; begin
    x:=production_ledger.post_journal('10000000-0000-0000-0000-000000000004','synthetic','[{"account_id":"00000000-0000-0000-0000-000000000011","amount_minor":100},{"account_id":"00000000-0000-0000-0000-000000000012","amount_minor":-100}]');
    if (select count(*) from production_ledger.journals)<>1 or (select count(*) from production_ledger.workflow_audit where operation='journal')<>1 or (select count(*) from production_ledger.journal_entries where journal_id=x)<>2 then raise exception 'Journal idempotency failed'; end if;
    begin update production_ledger.workflow_audit set operation='cycle' where result_id=x; raise exception 'Audit mutation accepted'; exception when raise_exception then if sqlerrm not like 'Production ledger records are immutable%' then raise; end if; end;
  end $$;`);
  const bad = spawnSync('docker',['exec','-i',container,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-q'],{encoding:'utf8',input:`select set_config('test.uid','00000000-0000-0000-0000-000000000001',false),set_config('test.admin','true',false); select production_ledger.post_journal('10000000-0000-0000-0000-000000000005','synthetic','[{"account_id":"00000000-0000-0000-0000-000000000011","amount_minor":100},{"account_id":"00000000-0000-0000-0000-000000000012","amount_minor":-99}]');`});
  if (bad.status===0 || !bad.stderr.includes('Journal must contain balanced')) throw new Error('Unbalanced journal was not rejected');
  sql(`do $$ begin if exists(select 1 from production_ledger.workflow_requests where idempotency_key='10000000-0000-0000-0000-000000000005') or exists(select 1 from production_ledger.workflow_audit where request_key='10000000-0000-0000-0000-000000000005') then raise exception 'Failed journal persisted partial records'; end if; end $$;`);
  console.log('PASS: isolated workflow authorization, disabled production writes, 30-day terms, verified profit, idempotency, audit, journal balance and rollback.');
} catch(e) { console.error(e.message); process.exitCode=1; }
finally { if(container && /^[a-f0-9]{64}$/.test(container)) try { docker(['stop','-t','1',container]); } catch(e) { console.error(e.message); process.exitCode=1; } }
