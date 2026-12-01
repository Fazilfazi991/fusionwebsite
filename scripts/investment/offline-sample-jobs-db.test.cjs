const {spawnSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
function docker(args,input){const r=spawnSync('docker',args,{input,encoding:'utf8',timeout:45000});if(r.error||r.status!==0)throw Error(r.stderr||r.error?.message);return r.stdout.trim();}
let c;
try {
 c=docker(['run','--rm','-d','--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17']);
 let ready=false; for(let i=0;i<30;i++){if(spawnSync('docker',['exec',c,'pg_isready','-h','127.0.0.1','-U','postgres']).status===0){ready=true;break;} Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1000);} if(!ready)throw Error('Postgres did not start');
 const sql=t=>docker(['exec','-i',c,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-q'],t);
 sql(`
 create role anon; create role authenticated; create role service_role;
 create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,banned_until timestamptz);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
 create function public.is_investment_admin() returns boolean language sql stable as $$select coalesce(current_setting('test.admin',true),'')='true'$$;
 create table public.investor_profiles(user_id uuid primary key,account_status text,onboarding_status text);
 create table public.admin_audit_logs(actor_id uuid,actor_role text,action text,affected_table text,affected_record_id uuid,new_state jsonb);
 create function public.offline_record_immutable() returns trigger language plpgsql as $$begin raise exception 'immutable'; end$$;
 create schema storage; create table storage.buckets(id text primary key,public boolean); create table storage.objects(bucket_id text,name text,metadata jsonb);
 insert into auth.users values('00000000-0000-0000-0000-000000000001',now(),null),('00000000-0000-0000-0000-000000000002',now(),null);
 insert into public.investor_profiles values('00000000-0000-0000-0000-000000000002','active','active');
 insert into storage.buckets values('investor-private',false);
 create table public.offline_synthetic_approvals(submission_id uuid primary key,source_snapshot jsonb);
 insert into public.offline_synthetic_approvals values('00000000-0000-0000-0000-000000000010','{"investor_id":"00000000-0000-0000-0000-000000000002"}');
 `);
 sql(readFileSync(join(__dirname,'../../supabase/migrations/20261130155602_offline_investor_documents.sql'),'utf8'));
 sql(readFileSync(join(__dirname,'../../supabase/migrations/20261201050410_offline_sample_document_jobs.sql'),'utf8'));
 sql(`
 set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false); select set_config('test.admin','true',false);
 do $$declare a jsonb; b jsonb; begin
  a:=public.reserve_offline_sample_documents('00000000-0000-0000-0000-000000000010'); b:=public.reserve_offline_sample_documents('00000000-0000-0000-0000-000000000010'); if a<>b then raise exception 'Retry changed jobs'; end if;
  begin perform public.reserve_offline_sample_documents('00000000-0000-0000-0000-000000000099'); raise exception 'Unmarked accepted'; exception when raise_exception then if sqlerrm <> 'Synthetic approval unavailable' then raise; end if; end;
  if (select documents_ready from public.list_offline_sample_status()) then raise exception 'Marked ready before upload'; end if;
 end$$;
 reset role;
 insert into storage.objects select 'investor-private','00000000-0000-0000-0000-000000000002/offline-documents/'||document_id||'.pdf','{"size":100}'::jsonb from public.offline_sample_document_jobs;
 set role authenticated;
 do $$begin
  perform public.complete_offline_sample_document('00000000-0000-0000-0000-000000000010','agreement',repeat('a',64),100);
  perform public.complete_offline_sample_document('00000000-0000-0000-0000-000000000010','agreement',repeat('a',64),100);
  perform public.complete_offline_sample_document('00000000-0000-0000-0000-000000000010','receipt',repeat('b',64),100);
  if not (select documents_ready from public.list_offline_sample_status()) then raise exception 'Samples not ready'; end if;
  begin perform public.complete_offline_sample_document('00000000-0000-0000-0000-000000000010','agreement',repeat('c',64),100); raise exception 'Integrity mismatch accepted'; exception when raise_exception then if sqlerrm<>'Sample integrity conflict' then raise; end if; end;
 end$$;
 select set_config('test.admin','false',false);
 do $$begin
  begin perform public.reserve_offline_sample_documents('00000000-0000-0000-0000-000000000010'); raise exception 'Non-admin accepted'; exception when raise_exception then if sqlerrm<>'Administrator access required' then raise; end if; end;
 end$$;
 `);
 console.log('PASS: synthetic-only jobs, private objects, idempotency, integrity, authorization and status');
} finally {if(c)spawnSync('docker',['rm','-f',c],{encoding:'utf8'});}
