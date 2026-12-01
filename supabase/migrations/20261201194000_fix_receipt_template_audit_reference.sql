-- The template itself has no UUID record. Keep its immutable key in new_state and
-- leave the audit record reference null rather than coercing the key into a UUID.
create or replace function public.approve_final_receipt_template(p_template_sha256 text) returns void
language plpgsql security definer set search_path=''
as $$
begin
  if auth.uid() is null or not coalesce(public.is_investment_admin(), false) then
    raise exception 'Administrator access required';
  end if;
  if p_template_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid receipt template';
  end if;
  insert into public.offline_final_receipt_templates(template_key,sha256,approved_by)
  values('fusion_ventures_digital_payment_receipt',p_template_sha256,auth.uid())
  on conflict (template_key) do nothing;
  insert into public.admin_audit_logs(actor_id,actor_role,action,affected_table,affected_record_id,new_state)
  values(auth.uid(),'admin','approve_final_receipt_template','offline_final_receipt_templates',null,jsonb_build_object('template_key','fusion_ventures_digital_payment_receipt','sha256',p_template_sha256));
end $$;

revoke all on function public.approve_final_receipt_template(text) from public, anon, service_role;
grant execute on function public.approve_final_receipt_template(text) to authenticated;
