# Investor portal rollback runbook

Scope: Supabase project `jpddsnfkwnahoqvxcbbv`, the five prepared `20261130` investor migrations (screenshot-only onboarding, project/reconciliation, private document reads, pre-payment terms review, and sandbox QR configuration), and their matching application deployment. This is an operational procedure, not an instruction to run a rollback. None of these migrations was applied by this document.

## Rule: preserve data and security

The safest immediate rollback is an application maintenance deployment plus a write freeze, leaving the new database objects and all records intact. Do not restore an older database dump over the live database, drop new tables or columns, truncate data, delete documents, rewind sequences, or edit migration history. A pre-change backup cannot contain records created after it, and replacing the live database with it would erase those records. Do not make `synthetic_reference` NOT NULL again while screenshot-only rows may exist. Do not disable the reconciliation, review, representation, preflight, immutable-record or snapshot triggers simply to make the older application work.

The legacy sandbox settlement calculated principal plus 20%, and old Storage policies allowed direct unaudited PDF reads and deletion of screenshot evidence. Do not re-enable those behaviors in a rollback. The old application cannot be assumed compatible with the newer schema and triggers. Keep payment collection, credits, payouts, and new approvals disabled until a separately tested forward fix or a read-only maintenance application is ready.

## Before applying a migration

1. Record the current deployed Vercel deployment IDs, aliases, environment targets, and migration list, plus the matching application commit. Identify precisely which shared routes and clients can write to this project, including service-role workers and direct Supabase API clients. Document how they will be disabled and drained. A Vercel preview is not an isolated database.
2. Create an encrypted, access-controlled, restorable backup of the database and all private Storage objects, including object names and checksums. Verify restoration in an isolated environment and verify object contents. A database dump contains Storage metadata, not the underlying objects. Preserve the pre-change backup separately from any later backup. Record the backup time and restoration test; do not record credentials in this file or migration repository.
3. Export the live role grants, column grants, policies, function definitions and ownership, trigger definitions, sequence positions, RLS flags, and storage bucket configuration **before** changing anything. The existing restored backup was made with `--no-owner --no-acl`; it cannot establish original owners or grants. A successful restore of that dump does not prove the original permission state. Store catalog exports securely alongside the backup; they may reveal sensitive object names or configuration. Do not assume repository migrations describe the current live catalog.
4. Capture baseline aggregate counts and maximum reference sequence values, and collect backup checksums. Verify an isolated clone with representative existing records, including screenshot-only submissions, pending reviews, approved records, complete and pending document jobs, audit logs, Storage metadata, and existing immutable snapshots. Do not copy private records into logs or issue trackers.
5. Test this runbook and the maintenance application against the isolated clone, including role/ACL comparisons, RLS, server-mediated document access, historical records, and restart/rollback after a worker failure. The pending migrations and rollback must be reviewed against the actual production catalog, not only local stubs.

Suggested **read-only** catalog capture queries, run with an authorized administrative SQL client, save each result as restricted backup material:

```sql
-- RLS and table owners in the affected schemas.
select n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity,
       pg_get_userbyid(c.relowner) as owner
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where n.nspname in ('public','storage') and c.relkind in ('r','p')
order by 1,2;

-- Full policy predicates and roles, including Storage policies.
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies where schemaname in ('public','storage') order by 1,2,3;

-- Function definitions and their owner/ACL (do not paste results into chat).
select n.nspname, p.oid::regprocedure::text as signature,
       pg_get_userbyid(p.proowner) as owner, p.proacl::text as acl,
       pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and (p.proname like '%sandbox%' or p.proname like '%investor%'
 or p.proname in ('submit_onboarding_payment','review_onboarding_payment','record_submission_file_access'))
order by 1,2;

-- Explicit table and column grants. Capture grants to PUBLIC as well as roles.
select * from information_schema.role_table_grants where table_schema in ('public','storage') order by table_schema,table_name,grantee,privilege_type;
select * from information_schema.column_privileges where table_schema in ('public','storage') order by table_schema,table_name,column_name,grantee,privilege_type;

select n.nspname,c.relname,t.tgname,pg_get_triggerdef(t.oid) as definition
from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
where not t.tgisinternal and n.nspname in ('public','storage') order by 1,2,3;
```

`information_schema` views can omit grants invisible to the current role. Capture expanded ACLs using `aclexplode` for tables, columns and routines as well, including `PUBLIC`, default ACLs, role memberships and function owner; compare the actual authenticated and service-role effective privileges with `has_table_privilege`, `has_column_privilege` and `has_function_privilege`. Explicitly inspect the `storage` schema and private bucket; do not change service-owned Supabase policies or roles wholesale. The two replaced existing functions are `public.submit_onboarding_payment(uuid,bigint,text,uuid,text)` and `public.verify_sandbox_payment(uuid,text)`; the latter's earlier repository body is in `20261129100000_private_investor_onboarding.sql`, but the actual pre-change `pg_get_functiondef`, owner and ACL capture is authoritative. `CREATE OR REPLACE FUNCTION` preserves existing ACLs and ownership rather than restoring them from a dump. Capture and verify the precise pre-change privileges separately.

## Incident response after deployment

1. Record the incident time and current deployment and database migration versions. Put the investment UI and all investment/admin mutation routes into a controlled maintenance state. Stop schedulers and document workers; block direct write-capable service-role clients and drain in-flight requests. Keep the public corporate site available if it is unaffected. Protect all reads and continue audit logging if read access is intentionally retained.
2. Freeze authenticated direct write paths as well as HTTP routes: assess and revoke access to every mutating RPC and direct write grant on investor/payment/document/Storage tables, including `submit_onboarding_payment`, `review_onboarding_payment`, `verify_sandbox_payment`, status/withdrawal/reinvestment/settlement functions, `record_sandbox_reconciliation`, project/QR settings functions, and job/preflight service RPCs. Revoke from `PUBLIC`, `anon`, `authenticated`, and where appropriate `service_role` after the catalog inventory; account for role memberships and `SECURITY DEFINER` functions that call other functions as owner. A route-only freeze or revoking one RPC does not block service-role writes or indirect owner calls. Do not revoke admin sign-in or unrelated project functionality. Run and verify the tested, project-specific freeze script through the authorized database operator; no universal automatic revoke is supplied here because role memberships and unrelated objects must first be inspected.
3. Take a **second** database and private-object backup after writers have drained. Preserve the earlier pre-change backup. Verify backups and log object counts and checksums. Check for uploads between the database snapshot and object snapshot. Do not delete orphaned objects during the incident.
4. Inventory all post-change rows and dependencies: new/updated investor profiles and addresses, invitations and project associations, payment submissions including missing references, reconciliation records, project/partner versions, term reviews, investments, ledger entries, receipts, document metadata and job states, audit logs, QR config, and files. Do not copy PII or keys into logs. Save counts and checksums. Compare immutable snapshots against their investments. A failed document job may be retryable; do not generate a replacement silently.
5. Roll back the Vercel alias to the previously recorded **maintenance/read-only compatible** deployment, not blindly to the previous live application. Verify the chosen deployment does not perform database writes or expose direct Storage URLs. If no such build exists, leave the protected preview unavailable rather than routing users to an incompatible or unsafe build. Preserve deployment protection.
6. Prefer a forward repair preserving all rows. If an old function definition must be restored, apply it first to an isolated clone using the captured pre-change definition, then compare `pg_get_functiondef`, owner, explicit and effective grants, policies, and trigger interactions against the exported baseline. Restore only the named function definition as a reviewed migration; keep dangerous legacy settlement and unaudited file access disabled. Do not disable or remove newer guards without a separately tested replacement that preserves the reviewed terms, reconciliation, document access, immutable versions, and newer records. Old definitions may refer to different table constraints and cannot be safely switched on automatically.
7. Do not restore obsolete ACLs or broad Storage policies merely because they were present before the change. Re-establish the minimum verified access needed for the selected maintenance or repaired version, using the pre-change and post-change catalog snapshots as evidence. Do not grant `PUBLIC`, `anon`, or `authenticated` blanket access to server-only job, preflight, Storage, ledger or audit objects. The database backup taken with `--no-owner --no-acl` is not an ACL restoration source. Keep a separate reviewed security migration that records intentional privilege changes.
8. On the isolated clone, test investor A/B isolation, denied direct document reads and screenshot deletes, authorized audited document preview/download, old and newly created records, missing-reference submissions, invitation review binding, both approval routes, preflight expiry and changed data, repeat approval, retry after an object upload, and no fixed-return settlement. Check all new project, snapshot, review, job, audit, sequence and Storage records survive. Compare counts/checksums against the post-change backup.
9. Apply only the reviewed forward repair and matching application deployment. Run the same smoke tests with synthetic data. Restore only the tested minimum grants required by that release; leave financial operations disabled. Monitor logs without sensitive data. Record the incident, backup identifiers, exact SQL and deployment IDs, permission diffs, tests and operator actions.

If the project cannot be backed up and the restore and security exports cannot be verified, leave the maintenance freeze in place and escalate to the project owner. No procedure here treats an untested restore as a safe rollback.
