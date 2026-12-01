-- Full identifiers are encrypted by the server before insertion. The database
-- stores only ciphertext and continues to expose the masked final four for
-- ordinary operational views.
alter table public.offline_applications add column identity_encrypted text;
comment on column public.offline_applications.identity_encrypted is 'Server-side AES-256-GCM ciphertext; never return through client APIs.';

-- Replace broad table SELECT with only the fields the administrator UI needs.
-- This deliberately omits the encrypted identifier and internal claim values.
revoke select on public.offline_applications from authenticated;
grant select(id,name,mobile,email,address,identity_type,identity_last4,reference,amount_minor,transaction_date,status,reviewed_by,evidence_reference,synthetic,submission_id,created_at,reviewed_at,screenshot_path) on public.offline_applications to authenticated;

grant insert(identity_encrypted) on public.offline_applications to service_role;
