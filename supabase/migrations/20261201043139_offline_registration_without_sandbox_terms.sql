-- Offline applicants report transactions already completed outside the portal.
-- They must not depend on sandbox investment terms or enable collection.
-- Legacy invitations retain their existing terms binding.
create or replace function public.bind_invitation_global_terms()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.self_registered is true and new.status = 'consumed'
    and new.auth_user_id is not null and new.created_by = new.auth_user_id
    and new.project_terms_id is null and new.global_terms_id is null then
  return new;
 end if;
 if new.project_terms_id is null then
  select id into new.global_terms_id from public.sandbox_global_terms order by version desc limit 1;
  if new.global_terms_id is null then raise exception 'Global sandbox terms must be configured first'; end if;
 elsif new.global_terms_id is not null then
  raise exception 'Choose one terms version';
 end if;
 return new;
end; $$;
