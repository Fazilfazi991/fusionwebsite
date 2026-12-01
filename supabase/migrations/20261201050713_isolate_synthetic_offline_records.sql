-- Sample approvals are not confirmed funds and cannot have actual financial
-- events or requests attached. Existing real records are unaffected.
create function public.guard_synthetic_offline_activity() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists (select 1 from public.offline_synthetic_approvals s where s.investment_id=new.investment_id) then
  raise exception 'Sample investments cannot have financial activity';
 end if;
 return new;
end $$;
revoke all on function public.guard_synthetic_offline_activity() from public,anon,authenticated,service_role;
create trigger no_synthetic_offline_events before insert on public.offline_investment_events for each row execute function public.guard_synthetic_offline_activity();
create trigger no_synthetic_offline_requests before insert on public.offline_investment_requests for each row execute function public.guard_synthetic_offline_activity();

-- Return only the caller's own sample record IDs; no private snapshot fields.
create function public.own_synthetic_offline_record_ids() returns table(submission_id uuid,investment_id uuid)
language sql stable security definer set search_path='' as $$
 select s.submission_id,s.investment_id from public.offline_synthetic_approvals s
 join public.offline_investments i on i.id=s.investment_id
 where i.investor_id=auth.uid() and public.offline_investor_is_active()
$$;
revoke all on function public.own_synthetic_offline_record_ids() from public,anon,service_role;
grant execute on function public.own_synthetic_offline_record_ids() to authenticated;
