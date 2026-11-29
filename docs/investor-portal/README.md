# Fusion Ventures Investor Portal

The investor portal is a Supabase-backed sandbox. Investor sessions, account status, review workflows, and ledger actions are server-authorized. It records simulated data only and does not accept or pay real funds.

## Routes

- `/investment` and `/investment/dashboard` — investor overview
- `/investment/login` — investor sign-in and password recovery
- `/investment/portfolio`, `/investment/add-funds`, `/investment/withdraw`, `/investment/reinvest`, `/investment/history`, `/investment/profile`, `/investment/support`, `/investment/documents`
- `/admin/investments` — admin overview
- `/admin/investments/investors`, `/admin/investments/deposits`, `/admin/investments/portfolio`, `/admin/investments/withdrawals`, `/admin/investments/documents`, `/admin/investments/reports`, `/admin/investments/audit-logs`, `/admin/investments/settings`

## Demonstration behavior

Each investor account has independent 30-day records. Projection values use simple interest at 20% per 30 days and completed 24-hour periods. Investor and administrative records are stored in Supabase. Payment references are synthetic; verifying a submission creates sandbox-only investment and ledger rows. A payment submission appears in the admin review queue; marking it verified creates a watermarked simulated receipt. Documents are delivered through an authenticated server route that audits access and generates a watermarked A4 PDF when no stored version exists. History can be exported as CSV.

Every portal view displays a demo notice. The payment receipt preview says “SIMULATED PAYMENT — NOT PROOF OF FUNDS RECEIVED”; agreements say “SAMPLE — NOT LEGALLY BINDING.”

## Required work before production

Before user access is enabled, configure the investor portal's isolated Supabase URL, publishable key, server-only secret key and site URL; apply and validate the migration against the dedicated Supabase project; configure email templates and redirect allowlists; bootstrap an administrator account; validate private storage and outbound invitations; and review legal document templates, entity details and the confirmed website domain. Immutable production document versions and notification delivery still need implementation. Real payments and payouts remain disabled.

## Initial sandbox administrator

1. Use a dedicated sandbox Supabase project. In Supabase Auth settings, disable public sign-ups, require passwords of at least 12 characters, review the Auth rate limits for sign-in and password reset, configure the sender email, and allow the exact local, preview and approved site callback URLs.
2. Invite the approved administrator email from Supabase Dashboard → Authentication → Users. The administrator sets their own password from the invitation link; sign-in uses email and password, with no MFA requirement in this phase.
3. Before the invited user signs in, grant the trusted administrator role in the Supabase SQL Editor. Replace the example email with the approved address:

   ```sql
   update auth.users
   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
     || jsonb_build_object('investment_role', 'admin')
   where email = 'admin@example.com';
   ```

4. Add the four variables from `.env.example` to the local environment and the Vercel environment for the investor portal. Keep `INVESTOR_SUPABASE_SECRET_KEY` server-only. Set `INVESTOR_SITE_URL` to the exact origin used for that environment, without a trailing slash. These investor-specific variables keep the existing website's Supabase configuration unchanged.
5. Sign in at `/investment/login` and confirm `/admin/investments` opens. An administrator role is read from trusted `app_metadata`; changing user-editable metadata does not grant administrator access.

Do not reuse production investor data for this setup. Keep the sandbox invitation-only and keep real payment, investment and withdrawal operations disabled.
