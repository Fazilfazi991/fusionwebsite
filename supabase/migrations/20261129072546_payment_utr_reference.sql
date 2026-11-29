-- Keep historical DEMO references intact while allowing test UTRs for new submissions.
alter table public.payment_submissions
  drop constraint if exists payment_submissions_synthetic_reference_check;

alter table public.payment_submissions
  add constraint payment_submissions_synthetic_reference_check
  check (
    synthetic_reference ~ '^DEMO-[A-Z0-9-]{4,48}$'
    or synthetic_reference ~ '^[A-Z0-9][A-Z0-9/-]{5,63}$'
  );
