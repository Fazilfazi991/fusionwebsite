// Synthetic adversarial RLS checks; uses only a fresh network-isolated database.
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
function run(args, input) {
  const result = spawnSync('docker', args, { input, encoding: 'utf8', timeout: 45000 });
  if (result.error || result.status !== 0) throw new Error(result.stderr || result.error?.message || 'Docker command failed');
  return result.stdout.trim();
}
let container;
try {
  container = run(['run','--rm','-d','--network','none','-e','POSTGRES_HOST_AUTH_METHOD=trust','postgres:17']);
  if (!/^[a-f0-9]{64}$/.test(container)) throw new Error('Unexpected disposable container ID');
  let ready = false;
  for (let i=0;i<30;i++) { if (spawnSync('docker',['exec',container,'pg_isready','-U','postgres']).status===0) { ready=true; break; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1000); }
  if (!ready) throw new Error('Database unavailable');
  const sql = input => run(['exec','-i',container,'psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-q'],input);
  sql(`create role anon; create role authenticated; create role service_role; create schema auth;
    create table auth.users(id uuid primary key,email_confirmed_at timestamptz,banned_until timestamptz,email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
    create table public.investor_profiles(user_id uuid primary key,account_status text,onboarding_status text, investor_reference text,full_name text,mobile text,address text,identity_type text,masked_identity text,approved_at timestamptz,updated_at timestamptz);
    create table public.investor_invitations(auth_user_id uuid,recipient_email text,recipient_name text,invitation_token_hash text,expires_at timestamptz,status text,created_by uuid,self_registered boolean);
    create table public.admin_audit_logs(id uuid default gen_random_uuid(),actor_id uuid,actor_role text,action text,affected_table text,affected_record_id uuid,previous_state jsonb,new_state jsonb);
    create function public.is_investment_admin() returns boolean language sql stable as $$ select coalesce(current_setting('request.jwt.claim.admin',true),'')='true' $$;
    grant select on public.investor_profiles to authenticated; grant execute on function public.is_investment_admin() to authenticated;`);
  sql(readFileSync(join(__dirname,'../../supabase/migrations/20261130160208_offline_recordkeeping.sql'),'utf8'));
  sql(readFileSync(join(__dirname,'../../supabase/migrations/20261130170736_offline_historical_submissions.sql'),'utf8'));
  // Reproduce the legacy sandbox trigger: offline registration must not require
  // configured terms, while ordinary invitations still must bind to them.
  sql(`alter table public.investor_invitations add column project_terms_id uuid, add column global_terms_id uuid;
    create table public.sandbox_global_terms(id uuid,version integer);
    create function public.bind_invitation_global_terms() returns trigger language plpgsql as $$ begin raise exception 'Global sandbox terms must be configured first'; end $$;
    create trigger bind_invitation_global_terms before insert on public.investor_invitations for each row execute function public.bind_invitation_global_terms();`);
  sql(readFileSync(join(__dirname,'../../supabase/migrations/20261201043139_offline_registration_without_sandbox_terms.sql'),'utf8'));
  sql(readFileSync(join(__dirname,'../../supabase/migrations/20261201050318_synthetic_offline_approval.sql'),'utf8'));
  sql(readFileSync(join(__dirname,'../../supabase/migrations/20261201050713_isolate_synthetic_offline_records.sql'),'utf8'));
  sql(`do $$ begin begin insert into public.investor_invitations(status,self_registered) values ('pending',false); raise exception 'Legacy terms gate bypassed'; exception when raise_exception then if sqlerrm<>'Global sandbox terms must be configured first' then raise; end if; end; end $$;`);
  sql(`insert into public.sandbox_global_terms values ('00000000-0000-0000-0000-000000000099',1),('00000000-0000-0000-0000-000000000098',2);
    insert into public.investor_invitations(status,self_registered) values ('pending',false);
    do $$ begin
      if (select global_terms_id from public.investor_invitations where status='pending') <> '00000000-0000-0000-0000-000000000098'::uuid then raise exception 'Legacy terms not bound to newest'; end if;
      begin insert into public.investor_invitations(status,self_registered,project_terms_id,global_terms_id) values ('pending',false,gen_random_uuid(),gen_random_uuid()); raise exception 'Conflicting terms accepted'; exception when raise_exception then if sqlerrm<>'Choose one terms version' then raise; end if; end;
    end $$;
    delete from public.investor_invitations; delete from public.sandbox_global_terms;`);
  sql(`insert into auth.users(id,email_confirmed_at) values ('00000000-0000-0000-0000-000000000001',now()),('00000000-0000-0000-0000-000000000002',now()),('00000000-0000-0000-0000-000000000003',null),('00000000-0000-0000-0000-000000000004',now());
    insert into public.investor_profiles values ('00000000-0000-0000-0000-000000000001','active','active'),('00000000-0000-0000-0000-000000000002','active','active'),('00000000-0000-0000-0000-000000000003','active','active');
    insert into public.offline_investments(id,investor_id,reference,principal_minor,start_date,evidence_reference,created_by,idempotency_key) values
    ('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','ONE',100000,current_date,'private-evidence','00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000021'),
    ('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000002','TWO',200000,current_date,'private-evidence','00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000022');
    insert into public.offline_investment_events(investment_id,kind,amount_minor,event_date,evidence_reference,created_by,idempotency_key) values
    ('00000000-0000-0000-0000-000000000011','confirmed_profit',100,current_date,'private-event','00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000023'),
    ('00000000-0000-0000-0000-000000000012','confirmed_profit',200,current_date,'private-event','00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000024');
    set role authenticated; select set_config('request.jwt.claim.admin','false',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
    do $$ begin
      if (select count(*) from public.offline_investments)<>1 or (select count(*) from public.offline_investment_events)<>1 then raise exception 'Cross-investor read possible'; end if;
      if has_column_privilege('authenticated','public.offline_investments','evidence_reference','select') or has_column_privilege('authenticated','public.offline_investment_events','evidence_reference','select') then raise exception 'Private evidence readable'; end if;
      begin perform public.request_offline_investment_action('00000000-0000-0000-0000-000000000012','withdrawal',100,'00000000-0000-0000-0000-000000000030'); raise exception 'Cross-investor request accepted'; exception when raise_exception then if sqlerrm<>'Investor record unavailable' then raise; end if; end;
      declare first_id uuid; retry_id uuid; begin
        first_id:=public.request_offline_investment_action('00000000-0000-0000-0000-000000000011','withdrawal',100,'00000000-0000-0000-0000-000000000031');
        retry_id:=public.request_offline_investment_action('00000000-0000-0000-0000-000000000011','withdrawal',100,'00000000-0000-0000-0000-000000000031');
        if first_id<>retry_id then raise exception 'Retry created a second request'; end if;
        begin perform public.request_offline_investment_action('00000000-0000-0000-0000-000000000011','withdrawal',101,'00000000-0000-0000-0000-000000000031'); raise exception 'Changed retry accepted'; exception when raise_exception then if sqlerrm<>'Idempotency conflict' then raise; end if; end;
        begin perform public.request_offline_investment_action('00000000-0000-0000-0000-000000000011','withdrawal',100000000001,'00000000-0000-0000-0000-000000000032'); raise exception 'Over-limit request accepted'; exception when check_violation then null; end;
      end;
    end $$;
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
    do $$ begin if (select count(*) from public.offline_investments)<>0 then raise exception 'Unverified account read allowed'; end if; end $$;
    reset role;
    do $$ begin if (select count(*) from public.admin_audit_logs where action='request_offline_investment_action')<>1 then raise exception 'Request audit not exactly once'; end if; end $$;
    set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false); select set_config('request.jwt.claim.admin','true',false);
    do $$ declare first_id uuid; retry_id uuid; begin
      first_id:=public.record_offline_investment('00000000-0000-0000-0000-000000000001','X''; DROP TABLE public.investor_profiles; --',12345,current_date,'test evidence','00000000-0000-0000-0000-000000000033');
      retry_id:=public.record_offline_investment('00000000-0000-0000-0000-000000000001','X''; DROP TABLE public.investor_profiles; --',12345,current_date,'test evidence','00000000-0000-0000-0000-000000000033');
      if first_id<>retry_id then raise exception 'Admin retry created a second record'; end if;
      begin perform public.record_offline_investment('00000000-0000-0000-0000-000000000001','DIFFERENT',12345,current_date,'test evidence','00000000-0000-0000-0000-000000000033'); raise exception 'Conflicting admin retry accepted'; exception when raise_exception then if sqlerrm<>'Idempotency conflict' then raise; end if; end;
    end $$;
    reset role;
    do $$ begin if to_regclass('public.investor_profiles') is null or (select count(*) from public.admin_audit_logs where action='record_offline_investment')<>1 then raise exception 'Input handling or audit failed'; end if; end $$;
    update public.investor_profiles set account_status='suspended' where user_id='00000000-0000-0000-0000-000000000001';
    set role authenticated; select set_config('request.jwt.claim.admin','false',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
    do $$ begin if (select count(*) from public.offline_investments)<>0 or (select count(*) from public.offline_investment_events)<>0 then raise exception 'Suspended account read allowed'; end if; end $$;`);
  sql(`reset role;
    update public.investor_profiles set account_status='active' where user_id='00000000-0000-0000-0000-000000000001';
    set role authenticated; select set_config('request.jwt.claim.admin','false',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
    do $$ declare first_id uuid; retry_id uuid; begin
      first_id:=public.submit_completed_offline_transaction('HISTORY123',20000,current_date,'00000000-0000-0000-0000-000000000040');
      retry_id:=public.submit_completed_offline_transaction('HISTORY123',20000,current_date,'00000000-0000-0000-0000-000000000040');
      if first_id<>retry_id then raise exception 'Historical retry created a second submission'; end if;
      begin perform public.submit_completed_offline_transaction('HISTORY123',20001,current_date,'00000000-0000-0000-0000-000000000040'); raise exception 'Historical conflicting retry accepted'; exception when raise_exception then if sqlerrm<>'Idempotency conflict' then raise; end if; end;
      begin perform public.review_completed_offline_transaction(first_id,'approved','verified','00000000-0000-0000-0000-000000000041'); raise exception 'Investor approved submission'; exception when raise_exception then if sqlerrm<>'Administrator access required' then raise; end if; end;
      begin update public.offline_historical_submissions set status='approved' where id=first_id; raise exception 'Direct update allowed'; exception when insufficient_privilege then null; end;
    end $$;
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
    do $$ begin
      if (select count(*) from public.offline_historical_submissions)<>0 then raise exception 'Other investor submission visible'; end if;
      begin perform public.submit_completed_offline_transaction('history123',20000,current_date,'00000000-0000-0000-0000-000000000042'); raise exception 'Duplicate reference accepted'; exception when unique_violation then null; end;
    end $$;
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
    do $$ begin begin perform public.submit_completed_offline_transaction('HISTORY456',20000,current_date,'00000000-0000-0000-0000-000000000043'); raise exception 'Unverified submission allowed'; exception when raise_exception then if sqlerrm<>'Verified applicant required' then raise; end if; end; end $$;
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false); select set_config('request.jwt.claim.admin','true',false);
    do $$ declare sub uuid; begin select id into sub from public.offline_historical_submissions where transaction_reference='HISTORY123'; perform public.review_completed_offline_transaction(sub,'approved','verified','00000000-0000-0000-0000-000000000041'); end $$;
    reset role;
    do $$ begin if (select count(*) from public.offline_investments where reference='HISTORY123')<>1 or (select count(*) from public.admin_audit_logs where action='submit_completed_offline_transaction')<>1 or (select count(*) from public.admin_audit_logs where action='review_completed_offline_transaction')<>1 then raise exception 'Approval record or audit missing'; end if; end $$;
    update public.investor_profiles set account_status='suspended',onboarding_status='details_submitted' where user_id='00000000-0000-0000-0000-000000000001';
    set role authenticated; select set_config('request.jwt.claim.admin','false',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
    do $$ begin if (select count(*) from public.offline_historical_submissions)<>0 then raise exception 'Suspended submission visible'; end if; begin perform public.submit_completed_offline_transaction('HISTORY789',20000,current_date,'00000000-0000-0000-0000-000000000044'); raise exception 'Suspended submission allowed'; exception when raise_exception then if sqlerrm<>'Verified applicant required' then raise; end if; end; end $$;`);
  sql(`reset role;
    insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000000005','new@example.invalid');
    select public.initialize_common_investor_application('00000000-0000-0000-0000-000000000005','new@example.invalid','New Applicant','1234567890',null,null,null,'INVNEW','hash');
    do $$ begin if not exists(select 1 from public.offline_pending_access where user_id='00000000-0000-0000-0000-000000000005' and state='pending') then raise exception 'New registration marker missing'; end if; end $$;
    update public.investor_profiles set onboarding_status='details_submitted' where user_id='00000000-0000-0000-0000-000000000005';
    set role authenticated; select set_config('request.jwt.claim.admin','false',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',false);
    do $$ begin begin perform public.submit_completed_offline_transaction('NEWTEST01',1000,current_date,'00000000-0000-0000-0000-000000000050'); raise exception 'Unverified pending submission allowed'; exception when raise_exception then if sqlerrm<>'Verified applicant required' then raise; end if; end; end $$;
    reset role; update auth.users set email_confirmed_at=now() where id='00000000-0000-0000-0000-000000000005';
    set role authenticated;
    select public.submit_completed_offline_transaction('NEWTEST01',1000,current_date,'00000000-0000-0000-0000-000000000050');
    do $$ begin if (select count(*) from public.offline_investments)<>0 then raise exception 'Pending dashboard data exposed'; end if; end $$;
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false); select set_config('request.jwt.claim.admin','true',false);
    do $$ declare sub uuid; begin select id into sub from public.offline_historical_submissions where transaction_reference='NEWTEST01'; perform public.review_completed_offline_transaction(sub,'approved','verified offline','00000000-0000-0000-0000-000000000051'); end $$;
    reset role;
    do $$ begin if not exists(select 1 from public.investor_profiles where user_id='00000000-0000-0000-0000-000000000005' and account_status='active' and onboarding_status='active') or not exists(select 1 from public.offline_pending_access where user_id='00000000-0000-0000-0000-000000000005' and state='consumed') or (select count(*) from public.offline_investments where reference='NEWTEST01')<>1 then raise exception 'Pending approval failed'; end if; end $$;`);
  sql(`reset role; select set_config('request.jwt.claim.admin','false',false);
    insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000000006','suspended@example.invalid'),('00000000-0000-0000-0000-000000000007','rejected@example.invalid');
    select public.initialize_common_investor_application('00000000-0000-0000-0000-000000000006','suspended@example.invalid','Suspended Applicant','1234567890',null,null,null,'INVSUSP','hash');
    select public.initialize_common_investor_application('00000000-0000-0000-0000-000000000007','rejected@example.invalid','Rejected Applicant','1234567890',null,null,null,'INVREJ','hash');
    update auth.users set email_confirmed_at=now() where id in ('00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000007');
    update public.investor_profiles set onboarding_status='details_submitted' where user_id in ('00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000007');
    set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',false);
    select public.submit_completed_offline_transaction('SUSPEND01',2000,current_date,'00000000-0000-0000-0000-000000000060');
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000007',false);
    select public.submit_completed_offline_transaction('REJECT001',2000,current_date,'00000000-0000-0000-0000-000000000061');
    reset role; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false); select set_config('request.jwt.claim.admin','true',false);
    update public.investor_profiles set account_status='suspended' where user_id='00000000-0000-0000-0000-000000000006';
    set role authenticated;
    do $$ declare sub uuid; begin
      select id into sub from public.offline_historical_submissions where transaction_reference='SUSPEND01';
      begin perform public.review_completed_offline_transaction(sub,'approved','verified','00000000-0000-0000-0000-000000000062'); raise exception 'Suspended applicant approved'; exception when raise_exception then if sqlerrm<>'Pending applicant unavailable' then raise; end if; end;
      select id into sub from public.offline_historical_submissions where transaction_reference='REJECT001';
      perform public.review_completed_offline_transaction(sub,'rejected','not verified','00000000-0000-0000-0000-000000000063');
    end $$;
    reset role;
    do $$ begin
      if exists(select 1 from public.offline_investments where reference in ('SUSPEND01','REJECT001')) or exists(select 1 from public.investor_profiles where user_id in ('00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000007') and account_status='active') then raise exception 'Rejected or suspended activated'; end if;
      if (select count(*) from public.offline_pending_access where user_id in ('00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000007') and state='revoked')<>2 then raise exception 'Suspension or rejection did not revoke marker'; end if;
      if (select count(*) from public.admin_audit_logs where action='approve_offline_applicant' and affected_record_id='00000000-0000-0000-0000-000000000005')<>1 then raise exception 'Approval audit missing'; end if;
    end $$;
    set role authenticated; select set_config('request.jwt.claim.admin','false',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',false);
    do $$ begin begin perform public.submit_completed_offline_transaction('SUSPEND02',2000,current_date,'00000000-0000-0000-0000-000000000064'); raise exception 'Admin-suspended submission allowed'; exception when raise_exception then if sqlerrm<>'Verified applicant required' then raise; end if; end; end $$;
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000007',false);
    do $$ begin begin perform public.submit_completed_offline_transaction('REJECT002',2000,current_date,'00000000-0000-0000-0000-000000000065'); raise exception 'Rejected submission allowed'; exception when raise_exception then if sqlerrm<>'Verified applicant required' then raise; end if; end; end $$;`);
  sql(`reset role; set role authenticated;
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false); select set_config('request.jwt.claim.admin','true',false);
    do $$ declare a uuid; b uuid; p uuid; s uuid; begin
      a:=public.record_offline_investment('00000000-0000-0000-0000-000000000005','CYCLE-A',100000,'2024-02-01','verified a',gen_random_uuid());
      b:=public.record_offline_investment('00000000-0000-0000-0000-000000000005','CYCLE-B',200000,'2024-02-15','verified b',gen_random_uuid());
      if (select maturity_date from public.offline_investments where id=a) <> date '2024-03-02' or (select maturity_date from public.offline_investments where id=b) <> date '2024-03-16' then raise exception 'Independent 30-day maturity calculation failed'; end if;
      p:=public.record_offline_investment_event(a,'confirmed_profit',12345,'2024-03-01','profit evidence','00000000-0000-0000-0000-000000000080');
      if p<>public.record_offline_investment_event(a,'confirmed_profit',12345,'2024-03-01','profit evidence','00000000-0000-0000-0000-000000000080') then raise exception 'Profit retry duplicated'; end if;
      s:=public.record_offline_investment_event(b,'offline_settlement',200000,'2024-03-16','settlement evidence','00000000-0000-0000-0000-000000000081');
      if not exists(select 1 from public.offline_investment_events where id=p and investment_id=a and kind='confirmed_profit' and amount_minor=12345) or not exists(select 1 from public.offline_investment_events where id=s and investment_id=b and kind='offline_settlement' and amount_minor=200000) then raise exception 'Confirmed event recorded incorrectly'; end if;
      begin perform public.record_offline_investment_event(b,'confirmed_profit',100,'2024-02-14','before start',gen_random_uuid()); raise exception 'Pre-investment event accepted'; exception when raise_exception then if sqlerrm<>'Invalid event date' then raise; end if; end;
      begin perform public.record_offline_investment_event(a,'confirmed_profit',12346,'2024-03-01','profit evidence','00000000-0000-0000-0000-000000000080'); raise exception 'Conflicting event retry accepted'; exception when raise_exception then if sqlerrm<>'Idempotency conflict' then raise; end if; end;
    end $$;
    reset role;
    do $$ begin if (select count(*) from public.admin_audit_logs where action='record_offline_investment_event' and affected_record_id in (select id from public.offline_investment_events where idempotency_key in ('00000000-0000-0000-0000-000000000080','00000000-0000-0000-0000-000000000081')))<>2 then raise exception 'Event audit missing or duplicated'; end if; end $$;
    set role authenticated; select set_config('request.jwt.claim.admin','false',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
    do $$ begin begin perform public.record_offline_investment_event((select id from public.offline_investments limit 1),'confirmed_profit',100,current_date,'unauthorized',gen_random_uuid()); raise exception 'Investor recorded event'; exception when raise_exception then if sqlerrm<>'Administrator access required' then raise; end if; end; end $$;`);
  sql(`reset role; select set_config('request.jwt.claim.admin','false',false);
    insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000000008','synthetic@example.invalid');
    select public.initialize_common_investor_application('00000000-0000-0000-0000-000000000008','synthetic@example.invalid','Synthetic Applicant','1234567890',null,null,null,'INVSYN','hash');
    update auth.users set email_confirmed_at=now() where id='00000000-0000-0000-0000-000000000008';
    update public.investor_profiles set onboarding_status='details_submitted' where user_id='00000000-0000-0000-0000-000000000008';
    set role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000008',false);
    select public.submit_completed_offline_transaction('SYNTHETIC01',10000,current_date,'00000000-0000-0000-0000-000000000090');
    do $$ declare sub uuid; begin select id into sub from public.offline_historical_submissions where transaction_reference='SYNTHETIC01'; begin perform public.review_synthetic_offline_submission(sub,'verified','00000000-0000-0000-0000-000000000091'); raise exception 'Applicant designated synthetic'; exception when raise_exception then if sqlerrm<>'Administrator access required' then raise; end if; end; end $$;
    select set_config('request.jwt.claim.admin','true',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
    do $$ declare sub uuid; source jsonb; begin select id into sub from public.offline_historical_submissions where transaction_reference='SYNTHETIC01';
      perform public.review_synthetic_offline_submission(sub,'verified','00000000-0000-0000-0000-000000000091');
      perform public.review_synthetic_offline_submission(sub,'verified','00000000-0000-0000-0000-000000000091');
      source:=public.get_synthetic_offline_document_source(sub);
      if source->>'full_name'<>'Synthetic Applicant' or source->>'reference'<>'SYNTHETIC01' or source->>'email'<>'synthetic@example.invalid' or (source->>'principal_minor')::bigint<>10000 then raise exception 'Synthetic snapshot incorrect'; end if;
      select id into sub from public.offline_historical_submissions where transaction_reference='NEWTEST01';
      begin perform public.review_synthetic_offline_submission(sub,'verified offline','00000000-0000-0000-0000-000000000051'); raise exception 'Existing approval relabeled'; exception when raise_exception then if sqlerrm<>'Submission already reviewed' then raise; end if; end;
    end $$;
    select set_config('request.jwt.claim.admin','false',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000008',false);
    do $$ declare sub uuid; begin select id into sub from public.offline_historical_submissions where transaction_reference='SYNTHETIC01';
      begin perform public.get_synthetic_offline_document_source(sub); raise exception 'Investor read private snapshot'; exception when raise_exception then if sqlerrm<>'Administrator access required' then raise; end if; end;
      begin perform count(*) from public.offline_synthetic_approvals; raise exception 'Investor read marker directly'; exception when insufficient_privilege then null; end;
      if (select count(*) from public.own_synthetic_offline_record_ids() where submission_id=sub)<>1 then raise exception 'Owner sample marker unavailable'; end if;
      begin perform public.request_offline_investment_action((select investment_id from public.offline_historical_submissions where id=sub),'withdrawal',100,gen_random_uuid()); raise exception 'Sample withdrawal accepted'; exception when raise_exception then if sqlerrm<>'Sample investments cannot have financial activity' then raise; end if; end;
      begin perform public.request_offline_investment_action((select investment_id from public.offline_historical_submissions where id=sub),'reinvestment',100,gen_random_uuid()); raise exception 'Sample reinvestment accepted'; exception when raise_exception then if sqlerrm<>'Sample investments cannot have financial activity' then raise; end if; end;
    end $$;
    select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
    do $$ begin if exists(select 1 from public.own_synthetic_offline_record_ids()) then raise exception 'Other investor sample marker visible'; end if; end $$;
    select set_config('request.jwt.claim.admin','true',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
    do $$ declare investment uuid; begin select investment_id into investment from public.offline_historical_submissions where transaction_reference='SYNTHETIC01';
      begin perform public.record_offline_investment_event(investment,'confirmed_profit',100,current_date,'sample evidence',gen_random_uuid()); raise exception 'Sample profit accepted'; exception when raise_exception then if sqlerrm<>'Sample investments cannot have financial activity' then raise; end if; end;
      begin perform public.record_offline_investment_event(investment,'offline_settlement',100,current_date,'sample evidence',gen_random_uuid()); raise exception 'Sample settlement accepted'; exception when raise_exception then if sqlerrm<>'Sample investments cannot have financial activity' then raise; end if; end;
    end $$;
    reset role;
    do $$ begin if (select count(*) from public.admin_audit_logs where action='designate_synthetic_offline_approval')<>1 then raise exception 'Synthetic designation audit duplicated or absent'; end if; begin update public.offline_synthetic_approvals set source_snapshot='{}'; raise exception 'Synthetic designation mutable'; exception when raise_exception then if sqlerrm<>'Offline records are immutable' then raise; end if; end; end $$;`);
  sql(readFileSync(join(__dirname,'../../supabase/migrations/20261201052753_company_profile_samples.sql'),'utf8'));
  sql(`do $$ begin
    if (select company_profile from public.offline_synthetic_approvals limit 1) <> 'legacy' then raise exception 'Existing sample profile changed'; end if;
    if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='offline_synthetic_approvals' and column_name='company_profile' and column_default like '%fvg_global%') then raise exception 'New sample profile missing'; end if;
  end $$;
  set role authenticated; select set_config('request.jwt.claim.admin','true',false); select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
  do $$ declare sub uuid; begin select id into sub from public.offline_historical_submissions where transaction_reference='SYNTHETIC01'; if public.get_synthetic_offline_document_source(sub)->>'company_profile'<>'legacy' then raise exception 'Legacy retry profile changed'; end if; end $$;`);

  sql(`reset role; alter table auth.users add column raw_app_meta_data jsonb default '{}'; create schema storage; create table storage.objects(id uuid); alter table storage.objects enable row level security;`);
  sql(readFileSync(join(__dirname,'../../supabase/migrations/20261201060007_admin_provisioned_applications.sql'),'utf8'));
  sql(readFileSync(join(__dirname,'../../supabase/migrations/20261201062459_application_payment_evidence.sql'),'utf8'));
  sql(readFileSync(join(__dirname,'../../supabase/migrations/20261201065503_encrypted_application_identity.sql'),'utf8'));
  sql(`insert into public.offline_applications(id,name,mobile,email,address,identity_type,identity_last4,reference,amount_minor,transaction_date) values('00000000-0000-0000-0000-000000000901','Synthetic Test','1234567890','synthetic@example.invalid','Synthetic address','Other','1234','NEWTEST901',100000,current_date);
  set role authenticated; select set_config('request.jwt.claim.admin','false',false);select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
  do $$ begin if (select count(*) from public.offline_applications)<>0 then raise exception 'Applications exposed'; end if; if has_column_privilege('authenticated','public.offline_applications','identity_encrypted','select') then raise exception 'Encrypted identity readable'; end if; begin perform public.claim_offline_application('00000000-0000-0000-0000-000000000901','approved','test evidence',true,gen_random_uuid(),current_date);raise exception 'Nonadmin approval'; exception when raise_exception then if sqlerrm<>'Administrator access required' then raise;end if;end;end $$;
  select set_config('request.jwt.claim.admin','true',false);select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
  select public.claim_offline_application('00000000-0000-0000-0000-000000000901','approved','verified synthetic',true,'00000000-0000-0000-0000-000000000902',current_date);
  reset role;
  insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) select auth_user_id,email,now(),jsonb_build_object('offline_application_id',id::text,'must_change_password',true) from public.offline_applications where id='00000000-0000-0000-0000-000000000901';
  set role authenticated;
  select public.finish_offline_application('00000000-0000-0000-0000-000000000901','00000000-0000-0000-0000-000000000902');
  reset role;select set_config('request.jwt.claim.sub',(select auth_user_id::text from public.offline_applications where id='00000000-0000-0000-0000-000000000901'),false);select set_config('request.jwt.claim.admin','false',false);set role authenticated;
  do $$ begin if not public.investor_password_change_required() or public.offline_investor_is_active() then raise exception 'Password gate absent';end if;if (select count(*) from public.offline_investments)<>0 then raise exception 'Pre-password data visible';end if;
  begin perform public.request_offline_investment_action(gen_random_uuid(),'withdrawal',100,gen_random_uuid());raise exception 'RPC bypass';exception when raise_exception then if sqlerrm<>'Change your temporary password before continuing' then raise;end if;end;end $$;
  reset role;select public.complete_initial_investor_password(auth.uid());set role authenticated;
  do $$ begin if public.investor_password_change_required() or not public.offline_investor_is_active() then raise exception 'Password completion failed';end if;if (select count(*) from public.offline_investments)<>1 then raise exception 'Approved dashboard data absent';end if;end $$;
  reset role;`);
  console.log('PASS: pending application privacy, admin provisioning, automatic sample approval, forced password RLS/RPC blocking and completion.');
  console.log('PASS: offline isolation, 30-day cycles, confirmed events, synthetic designation, company profiles, audit and account restrictions.');
} catch (error) { console.error(error.message); process.exitCode=1; }
finally { if (container && /^[a-f0-9]{64}$/.test(container)) { try { run(['stop','-t','1',container]); } catch (error) { console.error(error.message); process.exitCode=1; } } }
