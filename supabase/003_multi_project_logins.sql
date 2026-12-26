-- =====================================================================
-- MA Social CRM — migration 003: one client login → many projects.
--
-- One email + one password per client login. The admin assigns that login any number of
-- projects (= clients in the CRM) and, for each project, which platforms it may see.
--
-- Run AFTER schema.sql and 002, in Supabase → SQL Editor → New query → Run.
-- Safe to re-run. Existing client logins are moved over automatically (same email, same
-- password, same platforms) — nobody has to be re-invited.
-- If you ever re-run schema.sql or 002 again, run this file again afterwards.
-- =====================================================================

-- ---------- one row per client login (one email / password) ----------
create table if not exists public.client_logins (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid unique references auth.users(id) on delete cascade,
  username    text not null unique,                 -- the login email (lower case)
  active      boolean not null default true,
  created_at  bigint
);

-- ---------- one row per project assigned to a login ----------
create table if not exists public.client_login_projects (
  login_id    uuid not null references public.client_logins(id) on delete cascade,
  client_id   text not null references public.clients(id) on delete cascade,
  platforms   text[] not null default '{}',         -- platforms of this project the login may see
  created_at  bigint,
  primary key (login_id, client_id)
);
create index if not exists client_login_projects_client on public.client_login_projects (client_id);

-- ---------- move the old one-login-per-client rows over (then empty the old table) ----------
do $$ begin
  if to_regclass('public.client_access') is not null then
    insert into public.client_logins (user_id, username, active, created_at)
      select ca.user_id, lower(ca.username), ca.active, ca.created_at
      from public.client_access ca
      where not exists (select 1 from public.client_logins l where l.username = lower(ca.username))
    on conflict do nothing;

    insert into public.client_login_projects (login_id, client_id, platforms, created_at)
      select l.id, ca.client_id, ca.platforms, ca.created_at
      from public.client_access ca join public.client_logins l on l.username = lower(ca.username)
    on conflict do nothing;

    -- moved rows are removed from the old table so it can never grant access again
    delete from public.client_access ca
      where exists (select 1 from public.client_logins l
                    join public.client_login_projects p on p.login_id = l.id
                    where l.username = lower(ca.username) and p.client_id = ca.client_id);
  end if;
end $$;

-- =====================================================================
-- Helper functions for the security rules
-- =====================================================================
-- the signed-in client's active login (null for admins, deactivated logins and visitors)
create or replace function public.my_login_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.client_logins where user_id = auth.uid() and active
$$;

-- is this project assigned to my active login (with at least one platform)?
create or replace function public.can_see_client(cid text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.client_login_projects p
    join public.client_logins l on l.id = p.login_id
    where l.user_id = auth.uid() and l.active and p.client_id = cid and cardinality(p.platforms) > 0)
$$;

-- is this project + platform assigned to my active login?
create or replace function public.can_see(cid text, plat text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.client_login_projects p
    join public.client_logins l on l.id = p.login_id
    where l.user_id = auth.uid() and l.active and p.client_id = cid and plat = any (p.platforms))
$$;

-- =====================================================================
-- Row Level Security
-- admin = everything; client = read-only, only assigned projects + their permitted platforms
-- =====================================================================
alter table public.client_logins         enable row level security;
alter table public.client_login_projects enable row level security;

drop policy if exists client_logins_admin on public.client_logins;
create policy client_logins_admin on public.client_logins for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists client_logins_own on public.client_logins;
create policy client_logins_own on public.client_logins for select to authenticated
  using (user_id = auth.uid());

drop policy if exists client_login_projects_admin on public.client_login_projects;
create policy client_login_projects_admin on public.client_login_projects for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists client_login_projects_own on public.client_login_projects;
create policy client_login_projects_own on public.client_login_projects for select to authenticated
  using (login_id = public.my_login_id());

-- existing tables: replace the old single-client rules with the multi-project rules
drop policy if exists clients_own on public.clients;
create policy clients_own on public.clients for select to authenticated
  using (public.can_see_client(id));

drop policy if exists acts_own on public.daily_activities;
create policy acts_own on public.daily_activities for select to authenticated
  using (public.can_see(client_id, platform));

drop policy if exists mets_own on public.performance_metrics;
create policy mets_own on public.performance_metrics for select to authenticated
  using (public.can_see(client_id, platform));

drop policy if exists social_accounts_own on public.social_accounts;
create policy social_accounts_own on public.social_accounts for select to authenticated
  using (public.can_see(client_id, platform));

drop policy if exists tasks_own on public.tasks;
create policy tasks_own on public.tasks for select to authenticated
  using (visible_to_client and client_id is not null
         and (case when platform is null then public.can_see_client(client_id) else public.can_see(client_id, platform) end));

drop policy if exists reports_own on public.reports;
create policy reports_own on public.reports for select to authenticated
  using (client_id is not null and platform is not null and public.can_see(client_id, platform));

drop policy if exists files_own on public.files;
create policy files_own on public.files for select to authenticated
  using (client_id is not null
         and kind in ('post_image', 'client_document', 'report')
         and (case when platform is null then public.can_see_client(client_id) else public.can_see(client_id, platform) end));

-- Storage: <bucket>/<client_id>/<platform or 'general'>/<file>
drop policy if exists crm_storage_client_read on storage.objects;
create policy crm_storage_client_read on storage.objects for select to authenticated
  using (
    (bucket_id = 'client-documents' and public.can_see_client((storage.foldername(name))[1]))
    or (bucket_id in ('post-images', 'report-files')
        and public.can_see((storage.foldername(name))[1], (storage.foldername(name))[2]))
  );

-- =====================================================================
-- When a project's platforms change, drop removed platforms from every login that has it
-- =====================================================================
create or replace function public.sync_login_platforms() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.platforms is distinct from old.platforms then
    update public.client_login_projects
       set platforms = array(select x from unnest(platforms) x where x = any (new.platforms))
     where client_id = new.id and not (platforms <@ new.platforms);
  end if;
  return new;
end $$;
drop trigger if exists clients_sync_login_platforms on public.clients;
create trigger clients_sync_login_platforms after update of platforms on public.clients
  for each row execute function public.sync_login_platforms();

-- =====================================================================
-- Admin API only (/api/admin with the secret key): replace a login's projects in one step.
-- p_projects = [{"clientId": "...", "platforms": ["instagram", ...]}, ...]
-- =====================================================================
create or replace function public.admin_set_login_projects(p_login uuid, p_projects jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare it jsonb; cid text; pl text[]; cpl text[];
begin
  if not exists (select 1 from public.client_logins where id = p_login) then
    raise exception 'Client login not found.';
  end if;
  if jsonb_typeof(p_projects) is distinct from 'array' or jsonb_array_length(p_projects) = 0 then
    raise exception 'Assign at least one project.';
  end if;

  delete from public.client_login_projects
   where login_id = p_login
     and client_id not in (select e->>'clientId' from jsonb_array_elements(p_projects) e where e->>'clientId' is not null);

  for it in select * from jsonb_array_elements(p_projects) loop
    cid := it->>'clientId';
    select coalesce(array_agg(v), '{}') into pl
      from jsonb_array_elements_text(case when jsonb_typeof(it->'platforms') = 'array' then it->'platforms' else '[]'::jsonb end) v;
    select platforms into cpl from public.clients where id = cid;
    if cpl is null then raise exception 'Project not found.'; end if;
    if cardinality(pl) = 0 then raise exception 'Enable at least one platform for every project.'; end if;
    if not (pl <@ cpl) then raise exception 'Invalid platform for this project.'; end if;
    insert into public.client_login_projects (login_id, client_id, platforms, created_at)
      values (p_login, cid, pl, (extract(epoch from now()) * 1000)::bigint)
    on conflict (login_id, client_id) do update set platforms = excluded.platforms;
  end loop;
end $$;
revoke execute on function public.admin_set_login_projects(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.admin_set_login_projects(uuid, jsonb) to service_role;

-- make the new tables visible to the website immediately
notify pgrst, 'reload schema';

-- Done. Check with:
--   select l.username, l.active, p.client_id, p.platforms
--   from public.client_logins l left join public.client_login_projects p on p.login_id = l.id order by 1;
