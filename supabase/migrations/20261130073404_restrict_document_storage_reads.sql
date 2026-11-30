-- Investor PDFs must be delivered through the authorized audited server route.
-- Keep access to existing submission screenshots and deny authenticated
-- deletion of evidence. Orphan cleanup is reserved to trusted server code.
drop policy if exists investor_storage_read_self on storage.objects;
drop policy if exists investor_storage_read_admin on storage.objects;
drop policy if exists investor_storage_delete_own_submission on storage.objects;

create policy investor_storage_read_own_submission on storage.objects
for select to authenticated
using (
  bucket_id='investor-private'
  and (storage.foldername(name))[1]=(select auth.uid())::text
  and (storage.foldername(name))[2]='submissions'
  and exists (select 1 from public.investor_profiles p where p.user_id=(select auth.uid()) and p.account_status='active' and p.onboarding_status='active')
  and exists (select 1 from public.payment_submissions s where s.screenshot_path=storage.objects.name and s.user_id=(select auth.uid()))
);

create policy investor_storage_read_admin_submission on storage.objects
for select to authenticated
using (
  bucket_id='investor-private'
  and (storage.foldername(name))[2]='submissions'
  and (select public.is_investment_admin())
  and exists (select 1 from public.payment_submissions s where s.screenshot_path=storage.objects.name)
);
