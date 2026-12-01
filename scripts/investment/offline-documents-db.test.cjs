// Run with: node scripts/investment/offline-documents-db.test.cjs
// Uses only its own network-isolated, disposable PostgreSQL container.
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
  container = docker(['run','--rm','-d','--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17']);
  if (!/^[a-f0-9]{64}$/.test(container)) throw new Error('Unexpected container ID');
  let ready = false;
  for (let i=0;i<30;i++) {
    // TCP readiness skips the temporary socket-only server used during initdb.
    if (spawnSync('docker',['exec',container,'pg_isready','-h','127.0.0.1','-U','postgres']).status === 0) { ready=true; break; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1000);
  }
  if (!ready) throw new Error('Postgres did not start');
  const sql = text => docker(['exec','-i',container,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-q'],text);
  sql(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,banned_until timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
    create function public.is_investment_admin() returns boolean language sql stable as $$ select coalesce(current_setting('test.admin',true),'')='true' $$;
    create table public.investor_profiles(user_id uuid primary key,account_status text,onboarding_status text);
    create table public.admin_audit_logs(actor_id uuid,actor_role text,action text,affected_table text,affected_record_id uuid,new_state jsonb);
    create schema storage; create table storage.buckets(id text primary key,public boolean); create table storage.objects(bucket_id text,name text,metadata jsonb);
    grant select on public.investor_profiles to authenticated;
    insert into auth.users values('00000000-0000-0000-0000-000000000001',now(),null),('00000000-0000-0000-0000-000000000002',now(),null),('00000000-0000-0000-0000-000000000003',now(),null);
    insert into public.investor_profiles values('00000000-0000-0000-0000-000000000002','active','active'),('00000000-0000-0000-0000-000000000003','active','active');
    insert into storage.buckets values('investor-private',false);
    insert into storage.objects values('investor-private','00000000-0000-0000-0000-000000000002/offline-documents/00000000-0000-0000-0000-000000000010.pdf','{"size":100}');
  `);
  sql(readFileSync(join(__dirname,'../../supabase/migrations/20261130155602_offline_investor_documents.sql'),'utf8'));
  sql(`
    set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false); select set_config('test.admin','true',false);
    do $$ begin
      begin perform public.register_offline_investor_document('00000000-0000-0000-0000-000000000099','00000000-0000-0000-0000-000000000002','x','agreement',repeat('a',64),100); raise exception 'Missing private object accepted';
      exception when raise_exception then if sqlerrm <> 'Private document unavailable' then raise; end if; end;
    end $$;
    select public.register_offline_investor_document('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000002','Approved agreement','agreement',repeat('a',64),100);
    do $$ begin if (select count(*) from public.offline_investor_documents) <> 1 then raise exception 'Admin cannot list'; end if; end $$;
    select set_config('test.admin','false',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
    do $$ begin
      if (select count(*) from public.offline_investor_documents) <> 0 then raise exception 'Cross-investor list leak'; end if;
      begin perform public.authorize_offline_investor_document_access('00000000-0000-0000-0000-000000000010'); raise exception 'Cross-investor document leak';
      exception when raise_exception then if sqlerrm <> 'Document access denied' then raise; end if; end;
      begin perform public.register_offline_investor_document('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000003','x','other',repeat('a',64),100); raise exception 'Non-admin upload';
      exception when raise_exception then if sqlerrm <> 'Administrator access required' then raise; end if; end;
    end $$;
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
    do $$ begin if (select count(*) from public.offline_investor_documents) <> 1 then raise exception 'Owner cannot list'; end if; end $$;
    select public.authorize_offline_investor_document_access('00000000-0000-0000-0000-000000000010');
    reset role;
    do $$ begin if (select count(*) from public.admin_audit_logs where action in ('register_offline_investor_document','view_offline_investor_document')) <> 2 then raise exception 'Audit missing'; end if; end $$;
    update auth.users set email_confirmed_at=null where id='00000000-0000-0000-0000-000000000002';
    set role authenticated;
    do $$ begin
      if (select count(*) from public.offline_investor_documents) <> 0 then raise exception 'Unverified list leak'; end if;
      begin perform public.authorize_offline_investor_document_access('00000000-0000-0000-0000-000000000010'); raise exception 'Unverified document leak';
      exception when raise_exception then if sqlerrm <> 'Document access denied' then raise; end if; end;
    end $$;
    reset role;
    update auth.users set email_confirmed_at=now() where id='00000000-0000-0000-0000-000000000002';
    update public.investor_profiles set account_status='suspended' where user_id='00000000-0000-0000-0000-000000000002';
    set role authenticated;
    do $$ begin
      if (select count(*) from public.offline_investor_documents) <> 0 then raise exception 'Suspended list leak'; end if;
      begin perform public.authorize_offline_investor_document_access('00000000-0000-0000-0000-000000000010'); raise exception 'Suspended document leak';
      exception when raise_exception then if sqlerrm <> 'Document access denied' then raise; end if; end;
    end $$;
    reset role;
    do $$ begin begin update public.offline_investor_documents set title='changed'; raise exception 'Document metadata mutable';
      exception when raise_exception then if sqlerrm <> 'Offline document records are immutable' then raise; end if; end; end $$;
  `);
  console.log('PASS: offline PDF metadata is private, owner/admin authorized, audited and immutable.');
} catch (error) { console.error(error.message); process.exitCode=1; }
finally { if (container && /^[a-f0-9]{64}$/.test(container)) { try { docker(['stop','-t','1',container]); } catch (e) { console.error(e.message); process.exitCode=1; } } }
