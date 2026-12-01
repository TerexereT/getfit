-- Lee theme (y nombre) del perfil más reciente de una cuenta por correo.
-- Solo authenticated; no expone blob ni otros campos.

create or replace function public.lookup_account_theme(p_email text)
returns table(theme text, display_name text)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid;
  normalized text := lower(trim(coalesce(p_email, '')));
begin
  if normalized = '' or position('@' in normalized) = 0 then
    return;
  end if;

  select u.id into uid
  from auth.users u
  where lower(u.email) = normalized
  limit 1;

  if uid is null then
    return;
  end if;

  return query
  select ap.theme::text, ap.display_name::text
  from public.account_profiles ap
  where ap.user_id = uid
    and ap.deleted is not true
    and ap.theme in ('lima', 'rosa', 'azul', 'rojo')
  order by ap.updated_at_ms desc nulls last, ap.profile_id asc
  limit 1;
end;
$$;

comment on function public.lookup_account_theme(text) is
  'Devuelve theme/display_name del perfil más reciente de una cuenta por email (partners).';

revoke all on function public.lookup_account_theme(text) from public;
grant execute on function public.lookup_account_theme(text) to authenticated;
