-- NobodyMedia CRM migration 004: multi-platform activity + combined client reports
-- Run after schema.sql, 002_tasks_reports_storage.sql and 003_multi_project_logins.sql.
-- Additive and safe to re-run; legacy platform values remain intact.

alter table public.daily_activities
  add column if not exists platform_ids text[];

-- Backfill old single-platform activity records without changing their original platform.
update public.daily_activities
   set platform_ids = array[platform]
 where platform_ids is null or cardinality(platform_ids) = 0;

alter table public.daily_activities
  alter column platform_ids set default '{}'::text[];

-- Keep the legacy platform column populated as the primary platform for compatibility.
create or replace function public.normalize_activity_platforms() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.platform_ids is null or cardinality(new.platform_ids) = 0 then
    new.platform_ids := array[new.platform];
  end if;
  if new.platform is null or not (new.platform = any(new.platform_ids)) then
    new.platform := new.platform_ids[1];
  end if;
  if exists (
    select 1 from unnest(new.platform_ids) as u(platform_id)
    where not exists (select 1 from public.social_platforms sp where sp.id = u.platform_id)
  ) then raise exception 'One or more selected platforms are invalid.'; end if;
  return new;
end $$;
drop trigger if exists daily_activities_platforms_normalize on public.daily_activities;
create trigger daily_activities_platforms_normalize
before insert or update of platform, platform_ids on public.daily_activities
for each row execute function public.normalize_activity_platforms();

create index if not exists daily_activities_platform_ids_gin
  on public.daily_activities using gin (platform_ids);

-- Clients can read one activity if at least one platform attached to it is assigned to them.
create or replace function public.can_see_activity(cid text, plats text[], legacy_plat text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.client_login_projects p
    join public.client_logins l on l.id = p.login_id
    where l.user_id = auth.uid() and l.active and p.client_id = cid
      and cardinality(p.platforms) > 0
      and (coalesce(plats, array[legacy_plat]) && p.platforms
           or legacy_plat = any(p.platforms))
  )
$$;

drop policy if exists acts_own on public.daily_activities;
create policy acts_own on public.daily_activities for select to authenticated
  using (public.can_see_activity(client_id, platform_ids, platform));

-- Record the exact platform scope of every saved report. A client login can read a
-- combined report only when it is permitted to see every platform included in it.
alter table public.reports add column if not exists platforms text[] not null default '{}';
update public.reports r set platforms = case
  when r.platform is not null then array[r.platform]
  else coalesce((select c.platforms from public.clients c where c.id = r.client_id), '{}'::text[])
end
where cardinality(r.platforms) = 0;

create or replace function public.can_see_report(cid text, plats text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.client_login_projects p
    join public.client_logins l on l.id = p.login_id
    where l.user_id = auth.uid() and l.active and p.client_id = cid
      and cardinality(coalesce(plats, '{}'::text[])) > 0
      and coalesce(plats, '{}'::text[]) <@ p.platforms
  )
$$;

drop policy if exists reports_own on public.reports;
create policy reports_own on public.reports for select to authenticated
  using (client_id is not null and
    (case when platform is null then public.can_see_report(client_id, platforms)
          else public.can_see(client_id, platform) end));

-- Combined PDF files use <client_id>/all/<file>; retain per-platform storage rules too.
drop policy if exists crm_storage_client_read on storage.objects;
create policy crm_storage_client_read on storage.objects for select to authenticated
  using (
    (bucket_id = 'client-documents' and public.can_see_client((storage.foldername(name))[1]))
    or (bucket_id = 'post-images' and public.can_see((storage.foldername(name))[1], (storage.foldername(name))[2]))
    or (bucket_id = 'report-files' and (
      ((storage.foldername(name))[2] = 'all' and exists (select 1 from public.reports r where r.file_path = name and public.can_see_report(r.client_id, r.platforms)))
      or public.can_see((storage.foldername(name))[1], (storage.foldername(name))[2])
    ))
  );

notify pgrst, 'reload schema';
