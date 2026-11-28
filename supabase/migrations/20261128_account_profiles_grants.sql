-- Grants omitted from the first account_profiles apply; required for PostgREST/authenticated.
grant select, insert, update, delete on table public.user_blobs to authenticated;
grant select, insert, update, delete on table public.account_profiles to authenticated;
