-- Limit server-role access to the fields and operations used by onboarding.
grant select (id, auth_user_id, recipient_email, recipient_name, expected_amount_minor, invitation_token_hash, status, expires_at), insert on public.investor_invitations to service_role;
grant select (user_id, full_name, mobile, onboarding_status, masked_identity, identity_type), insert, update (full_name, mobile, identity_type, masked_identity, onboarding_status, updated_at) on public.investor_profiles to service_role;
grant select (invitation_id, amount_minor, synthetic_reference, status, created_at) on public.payment_submissions to service_role;
grant insert on public.admin_audit_logs to service_role;
