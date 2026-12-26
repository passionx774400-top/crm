-- =====================================================================
-- MA Social CRM — migration 002: social accounts, tasks & reminders, saved reports,
-- uploaded files, Supabase Storage buckets + security rules.
--
-- Run AFTER supabase/schema.sql, in Supabase → SQL Editor → New query → Run.
-- Safe to re-run. It never deletes or changes existing data.
-- =====================================================================

-- ---------- social media pages / accounts per client ----------
create table if not exists public.social_accounts (
  id          uuid primary key default gen_random_uuid(),
  client_id   text not null references public.clients(id) on delete cascade,
  platform    text not null references public.social_platforms(id),
  handle      text check (handle is null or length(handle) <= 120),
  page_name   text check (page_name is null or length(page_name) <= 160),
  url         text check (url is null or url ~* '^https?://'),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists social_accounts_unique on public.social_accounts (client_id, platform, coalesce(lower(handle), ''));
create index if not exists social_accounts_client on public.social_accounts (client_id);

-- ---------- tasks & reminders (admin work list; optionally shown to the client) ----------
create table if not exists public.tasks (
  id                 uuid primary key default gen_random_uuid(),
  client_id          text references public.clients(id) on delete cascade,
  platform           text references public.social_platforms(id),
  title              text not null check (length(trim(title)) between 2 and 200),
  details            text check (details is null or length(details) <= 4000),
  due_date           date,
  remind_at          timestamptz,
  status             text not null default 'open' check (status in ('open', 'in_progress', 'done', 'cancelled')),
  priority           text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  visible_to_client  boolean not null default false,
  completed_at       timestamptz,
  created_by         uuid default auth.uid() references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists tasks_client_due on public.tasks (client_id, due_date);
create index if not exists tasks_open_remind on public.tasks (remind_at) where status in ('open', 'in_progress');

-- ---------- saved reports (generated PDF / Excel files kept in Storage) ----------
create table if not exists public.reports (
  id           uuid primary key default gen_random_uuid(),
  client_id    text references public.clients(id) on delete cascade,      -- null = all clients summary
  platform     text references public.social_platforms(id),               -- null = all platforms
  report_type  text not null check (length(report_type) <= 40),
  period       text not null check (period in ('daily', 'weekly', 'monthly', 'yearly', 'custom')),
  period_from  date not null,
  period_to    date not null,
  title        text not null check (length(title) <= 300),
  file_format  text not null check (file_format in ('pdf', 'xlsx')),
  file_path    text not null unique,     -- path inside the 'report-files' bucket
  size_bytes   bigint check (size_bytes >= 0),
  created_by   uuid default auth.uid() references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  check (period_to >= period_from)
);
create index if not exists reports_client_period on public.reports (client_id, period_from desc);

-- ---------- uploaded files register (every Storage upload made by the CRM) ----------
create table if not exists public.files (
  id             uuid primary key default gen_random_uuid(),
  bucket         text not null check (bucket in ('post-images', 'client-documents', 'report-files', 'crm-uploads')),
  path           text not null,
  kind           text not null check (kind in ('post_image', 'client_document', 'report', 'other')),
  client_id      text references public.clients(id) on delete cascade,
  platform       text references public.social_platforms(id),
  activity_id    text references public.daily_activities(id) on delete set null,
  report_id      uuid references public.reports(id) on delete cascade,
  original_name  text check (original_name is null or length(original_name) <= 255),
  mime_type      text,
  size_bytes     bigint check (size_bytes >= 0),
  created_by     uuid default auth.uid() references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  unique (bucket, path)
);
create index if not exists files_client on public.files (client_id, created_at desc);
create index if not exists files_activity on public.files (activity_id);

-- ---------- proof screenshots: new ones live in Storage (old ones stay in the database) ----------
alter table public.activity_proofs add column if not exists storage_path text;
alter table public.activity_proofs alter column image drop not null;
do $$ begin
  alter table public.activity_proofs add constraint activity_proofs_has_image check (image is not null or storage_path is not null);
exception when duplicate_object then null; end $$;

-- ---------- extra indexes for reports and filters ----------
create index if not exists daily_activities_client_platform_date on public.daily_activities (client_id, platform, date);
create index if not exists performance_metrics_to on public.performance_metrics (period_to);
create index if not exists activity_logs_client on public.activity_logs (client_id, ts desc);

-- ---------- keep updated_at current ----------
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if tg_table_name = 'tasks' then
    if new.status = 'done' and old.status is distinct from 'done' then new.completed_at := now();
    elsif new.status <> 'done' then new.completed_at := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists social_accounts_touch on public.social_accounts;
create trigger social_accounts_touch before update on public.social_accounts for each row execute function public.touch_updated_at();
drop trigger if exists tasks_touch on public.tasks;
create trigger tasks_touch before update on public.tasks for each row execute function public.touch_updated_at();

-- =====================================================================
-- Row Level Security for the new tables
-- admin = everything; client = read-only, own client + permitted platforms
-- =====================================================================
alter table public.social_accounts enable row level security;
alter table public.tasks           enable row level security;
alter table public.reports         enable row level security;
alter table public.files           enable row level security;

drop policy if exists social_accounts_admin on public.social_accounts;
create policy social_accounts_admin on public.social_accounts for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists social_accounts_own on public.social_accounts;
create policy social_accounts_own on public.social_accounts for select to authenticated
  using (client_id = public.my_client_id() and platform = any (public.my_platforms()));

drop policy if exists tasks_admin on public.tasks;
create policy tasks_admin on public.tasks for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists tasks_own on public.tasks;
create policy tasks_own on public.tasks for select to authenticated
  using (visible_to_client and client_id = public.my_client_id()
         and (platform is null or platform = any (public.my_platforms())));

drop policy if exists reports_admin on public.reports;
create policy reports_admin on public.reports for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists reports_own on public.reports;
create policy reports_own on public.reports for select to authenticated
  using (client_id = public.my_client_id() and platform = any (public.my_platforms()));

drop policy if exists files_admin on public.files;
create policy files_admin on public.files for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists files_own on public.files;
create policy files_own on public.files for select to authenticated
  using (client_id = public.my_client_id()
         and (platform is null or platform = any (public.my_platforms()))
         and kind in ('post_image', 'client_document', 'report'));

-- =====================================================================
-- Supabase Storage: private buckets (files are only reachable through signed URLs / RLS)
-- Folder layout:  <bucket>/<client_id>/<platform or 'general'>/<file>
-- =====================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('post-images',      'post-images',      false, 5242880,  array['image/jpeg','image/png','image/webp','image/gif']),
  ('client-documents', 'client-documents', false, 20971520, null),
  ('report-files',     'report-files',     false, 20971520, array['application/pdf','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('crm-uploads',      'crm-uploads',      false, 10485760, null)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists crm_storage_admin_all on storage.objects;
create policy crm_storage_admin_all on storage.objects for all to authenticated
  using (bucket_id in ('post-images', 'client-documents', 'report-files', 'crm-uploads') and public.is_admin())
  with check (bucket_id in ('post-images', 'client-documents', 'report-files', 'crm-uploads') and public.is_admin());

-- clients: read-only, only their own folder; post images and reports only for permitted platforms
drop policy if exists crm_storage_client_read on storage.objects;
create policy crm_storage_client_read on storage.objects for select to authenticated
  using (
    public.my_client_id() is not null
    and (storage.foldername(name))[1] = public.my_client_id()
    and (
      bucket_id = 'client-documents'
      or (bucket_id in ('post-images', 'report-files') and (storage.foldername(name))[2] = any (public.my_platforms()))
    )
  );

-- Done. Check with:  select id, public from storage.buckets order by id;
