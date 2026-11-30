-- This configuration can only select the bundled, non-payable demo asset.
-- It cannot store, expose, or enable a real UPI/payment QR.
create table public.sandbox_qr_configuration (
 id boolean primary key default true check (id),
 beneficiary_label text not null check (length(trim(beneficiary_label)) between 1 and 120),
 instructions_mode text not null check (instructions_mode in ('test_reference', 'reference_or_image')),
 fixed_amount_minor bigint check (fixed_amount_minor between 100000 and 100000000000),
 status text not null check (status in ('disabled', 'sandbox')),
 image_key text not null default 'sandbox-not-payable-qr.svg' check (image_key = 'sandbox-not-payable-qr.svg'),
 updated_by uuid not null references auth.users(id), updated_at timestamptz not null default now()
);
alter table public.sandbox_qr_configuration enable row level security;
revoke all on public.sandbox_qr_configuration from public, anon, authenticated;
grant select on public.sandbox_qr_configuration to authenticated;
create policy sandbox_qr_admin_read on public.sandbox_qr_configuration for select to authenticated
 using ((select public.is_investment_admin()));

create function public.save_sandbox_qr_configuration(p_beneficiary_label text, p_instructions_mode text, p_fixed_amount_minor bigint, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare previous jsonb; current_config jsonb;
begin
 if auth.uid() is null or not (select public.is_investment_admin()) then raise exception 'Administrator access required'; end if;
 if p_beneficiary_label is null or length(trim(p_beneficiary_label)) not between 1 and 120
    or p_instructions_mode not in ('test_reference','reference_or_image')
    or p_status not in ('disabled','sandbox')
    or (p_fixed_amount_minor is not null and p_fixed_amount_minor not between 100000 and 100000000000)
 then raise exception 'Invalid sandbox configuration'; end if;
 select to_jsonb(q) into previous from public.sandbox_qr_configuration q where id = true for update;
 insert into public.sandbox_qr_configuration(id,beneficiary_label,instructions_mode,fixed_amount_minor,status,updated_by,updated_at)
 values(true,trim(p_beneficiary_label),p_instructions_mode,p_fixed_amount_minor,p_status,auth.uid(),now())
 on conflict(id) do update set beneficiary_label=excluded.beneficiary_label,instructions_mode=excluded.instructions_mode,
   fixed_amount_minor=excluded.fixed_amount_minor,status=excluded.status,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
 select to_jsonb(q) into current_config from public.sandbox_qr_configuration q where id = true;
 insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,previous_state,new_state)
 values(auth.uid(),'admin','save_sandbox_qr_configuration','sandbox_qr_configuration',null,previous,current_config);
end; $$;
revoke all on function public.save_sandbox_qr_configuration(text,text,bigint,text) from public,anon;
grant execute on function public.save_sandbox_qr_configuration(text,text,bigint,text) to authenticated;

create function public.get_invitee_sandbox_qr_configuration() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
 if auth.uid() is null or not exists(select 1 from public.investor_invitations i where i.auth_user_id=auth.uid() and (i.status='consumed' or (i.status='invited' and i.expires_at > now()))) then
   raise exception 'Invitation required';
 end if;
 select jsonb_build_object('beneficiaryLabel',q.beneficiary_label,'instructionsMode',q.instructions_mode,
   'fixedAmountMinor',q.fixed_amount_minor,'status',q.status,'imageKey',q.image_key) into result
 from public.sandbox_qr_configuration q where q.id=true;
 return result;
end; $$;
revoke all on function public.get_invitee_sandbox_qr_configuration() from public,anon;
grant execute on function public.get_invitee_sandbox_qr_configuration() to authenticated;

create function public.enforce_sandbox_qr_configuration() returns trigger
language plpgsql security definer set search_path = '' as $$
declare config public.sandbox_qr_configuration;
begin
 if new.invitation_id is null then return new; end if;
 select * into config from public.sandbox_qr_configuration where id=true;
 if not found or config.status <> 'sandbox' then raise exception 'Sandbox payment screen is unavailable'; end if;
 if config.fixed_amount_minor is not null and new.amount_minor <> config.fixed_amount_minor then
   raise exception 'Amount does not match sandbox configuration';
 end if;
 return new;
end; $$;
revoke all on function public.enforce_sandbox_qr_configuration() from public,anon,authenticated;
create trigger enforce_sandbox_qr_configuration before insert on public.payment_submissions
 for each row execute function public.enforce_sandbox_qr_configuration();
