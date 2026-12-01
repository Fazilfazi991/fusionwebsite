-- Sensitive settlement details are encrypted by the server before storage.
-- Only masks and verification state may cross an investor-facing API boundary.
create table public.investor_settlement_details (
  investor_id uuid primary key references auth.users(id) on delete restrict,
  preferred_method text check (preferred_method in ('bank','upi') or preferred_method is null),
  verification_status text not null default 'not_provided' check (verification_status in ('not_provided','pending','verified')),
  bank_account_holder_encrypted text,
  bank_name_encrypted text,
  bank_account_encrypted text,
  bank_ifsc_encrypted text,
  bank_account_masked text,
  upi_account_holder_encrypted text,
  upi_id_encrypted text,
  upi_masked text,
  verified_at timestamptz,
  verified_by uuid references auth.users(id) on delete restrict,
  cleared_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (bank_account_encrypted is null and bank_account_holder_encrypted is null and bank_name_encrypted is null and bank_ifsc_encrypted is null and bank_account_masked is null)
    or (bank_account_encrypted is not null and bank_account_holder_encrypted is not null and bank_name_encrypted is not null and bank_ifsc_encrypted is not null and bank_account_masked is not null)
  ),
  check (
    (upi_id_encrypted is null and upi_account_holder_encrypted is null and upi_masked is null)
    or (upi_id_encrypted is not null and upi_account_holder_encrypted is not null and upi_masked is not null)
  ),
  check ((preferred_method <> 'bank' or bank_account_encrypted is not null) and (preferred_method <> 'upi' or upi_id_encrypted is not null)),
  check ((verification_status <> 'verified') or (verified_at is not null and verified_by is not null))
);

comment on table public.investor_settlement_details is 'Encrypted investor bank and UPI settlement details; plaintext is server-only.';
comment on column public.investor_settlement_details.bank_account_encrypted is 'Server-side AES-256-GCM ciphertext; do not expose through Data API.';
comment on column public.investor_settlement_details.upi_id_encrypted is 'Server-side AES-256-GCM ciphertext; do not expose through Data API.';

alter table public.investor_settlement_details enable row level security;
revoke all on public.investor_settlement_details from public, anon, authenticated;
grant select, insert, update on public.investor_settlement_details to service_role;

create function public.touch_investor_settlement_details()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.touch_investor_settlement_details() from public, anon, authenticated;

create trigger investor_settlement_details_touch
before update on public.investor_settlement_details
for each row execute function public.touch_investor_settlement_details();

-- The API writes audit metadata only: existence, preferred method and verification
-- state. It deliberately never serializes ciphertext or decrypted settlement values.
grant insert on public.admin_audit_logs to service_role;
