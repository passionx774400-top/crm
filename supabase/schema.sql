-- =====================================================================
-- MA Social CRM — Supabase database
-- Run this whole file ONCE in Supabase → SQL Editor → New query → Run.
-- Safe to re-run: it only creates what is missing and replaces policies.
-- =====================================================================

create extension if not exists btree_gist;

-- ---------- admins + client users (role decides what each login can see) ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  role        text not null check (role in ('admin', 'client')),
  name        text,
  avatar      text,
  created_at  timestamptz not null default now()
);

-- ---------- CRM branding (one row) ----------
create table if not exists public.crm_settings (
  id            int primary key default 1 check (id = 1),
  crm_name      text not null default 'MA Social CRM',
  logo          text,          -- data URL, resized in the browser
  icon          text,          -- uploaded app icon (data URL) or null = use logo
  icon_png      text,          -- 512x512 PNG served at /api/icon
  icon_version  int  not null default 1,
  updated_at    timestamptz not null default now()
);
insert into public.crm_settings (id) values (1) on conflict (id) do nothing;

-- ---------- platforms ----------
create table if not exists public.social_platforms (
  id    text primary key,
  name  text not null
);
insert into public.social_platforms (id, name) values
  ('facebook','Facebook'), ('instagram','Instagram'), ('tiktok','TikTok'), ('youtube','YouTube'),
  ('linkedin','LinkedIn'), ('x','X (Twitter)'), ('other','Other')
on conflict (id) do nothing;

-- ---------- clients (platforms = the client's selected platforms) ----------
create table if not exists public.clients (
  id          text primary key,
  name        text not null check (length(trim(name)) >= 2),
  company     text,
  contact     text,
  notes       text,
  platforms   text[] not null default '{}',
  logo        text,
  color       text,
  created_at  bigint
);

-- ---------- daily activities: one row per client + platform + date + content type ----------
create table if not exists public.daily_activities (
  id           text primary key,
  client_id    text not null references public.clients(id) on delete cascade,
  platform     text not null references public.social_platforms(id),
  date         date not null,
  type         text not null check (type in ('image','carousel','reel','short','long','story','live','other')),
  qty          int  not null check (qty between 1 and 999),
  description  text,
  url          text,
  has_proof    boolean not null default false,
  created_at   bigint,
  edited_at    bigint,
  created_by   text
);
create index if not exists daily_activities_client_date on public.daily_activities (client_id, date);
create index if not exists daily_activities_date on public.daily_activities (date);

-- screenshots / media proof kept apart so the activity list loads fast
create table if not exists public.activity_proofs (
  activity_id  text primary key references public.daily_activities(id) on delete cascade,
  image        text not null
);

-- ---------- performance metrics ----------
-- reach/views/likes/comments/shares = total for the day or period
-- new_followers = increase (gained) in the day or period
-- followers_total = current total on the last day (snapshot, never added up)
create table if not exists public.performance_metrics (
  id               text primary key,
  client_id        text not null references public.clients(id) on delete cascade,
  platform         text not null references public.social_platforms(id),
  kind             text not null check (kind in ('daily','period')),
  period_from      date not null,
  period_to        date not null,
  reach            bigint check (reach >= 0),
  views            bigint check (views >= 0),
  new_followers    bigint check (new_followers >= 0),
  followers_total  bigint check (followers_total >= 0),
  likes            bigint check (likes >= 0),
  comments         bigint check (comments >= 0),
  shares           bigint check (shares >= 0),
  er               numeric(6,2) check (er between 0 and 100),
  notes            text,
  created_at       bigint,
  edited_at        bigint,
  created_by       text,
  check (period_to >= period_from)
);
-- the database itself refuses overlapping periods for the same client + platform (no double counting)
do $$ begin
  alter table public.performance_metrics add constraint performance_no_overlap
    exclude using gist (client_id with =, platform with =, daterange(period_from, period_to, '[]') with &&);
exception when duplicate_object or duplicate_table then null; end $$;
create index if not exists performance_metrics_client on public.performance_metrics (client_id, period_from);

-- ---------- client logins + which platforms each client may see ----------
create table if not exists public.client_access (
  client_id   text primary key references public.clients(id) on delete cascade,
  user_id     uuid unique references auth.users(id) on delete set null,
  username    text not null unique,          -- the client's login email
  platforms   text[] not null default '{}',  -- permitted platforms
  active      boolean not null default true,
  created_at  bigint
);

-- ---------- audit log (insert + read only; nobody can edit or delete it from the app) ----------
create table if not exists public.activity_logs (
  id         text primary key,
  ts         bigint not null,
  admin      text,
  action     text not null,
  entity     text,
  client_id  text,
  platform   text,
  details    text
);
create index if not exists activity_logs_ts on public.activity_logs (ts desc);

-- =====================================================================
-- Helper functions used by the security policies
-- =====================================================================
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;

create or replace function public.my_client_id() returns text
language sql stable security definer set search_path = public as $$
  select client_id from public.client_access where user_id = auth.uid() and active
$$;

create or replace function public.my_platforms() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce((select platforms from public.client_access where user_id = auth.uid() and active), '{}'::text[])
$$;

-- =====================================================================
-- Row Level Security: admin = everything; client = read-only, own client, permitted platforms only
-- =====================================================================
alter table public.profiles            enable row level security;
alter table public.crm_settings        enable row level security;
alter table public.social_platforms    enable row level security;
alter table public.clients             enable row level security;
alter table public.daily_activities    enable row level security;
alter table public.activity_proofs     enable row level security;
alter table public.performance_metrics enable row level security;
alter table public.client_access       enable row level security;
alter table public.activity_logs       enable row level security;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists profiles_admin_update on public.profiles;
create policy profiles_admin_update on public.profiles for update to authenticated
  using (public.is_admin() and id = auth.uid())
  with check (public.is_admin() and id = auth.uid() and role = 'admin');

drop policy if exists settings_read on public.crm_settings;
create policy settings_read on public.crm_settings for select to anon, authenticated using (true);
drop policy if exists settings_admin_update on public.crm_settings;
create policy settings_admin_update on public.crm_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists platforms_read on public.social_platforms;
create policy platforms_read on public.social_platforms for select to anon, authenticated using (true);

drop policy if exists clients_admin on public.clients;
create policy clients_admin on public.clients for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists clients_own on public.clients;
create policy clients_own on public.clients for select to authenticated
  using (id = public.my_client_id());

drop policy if exists acts_admin on public.daily_activities;
create policy acts_admin on public.daily_activities for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists acts_own on public.daily_activities;
create policy acts_own on public.daily_activities for select to authenticated
  using (client_id = public.my_client_id() and platform = any (public.my_platforms()));

drop policy if exists proofs_admin on public.activity_proofs;
create policy proofs_admin on public.activity_proofs for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists mets_admin on public.performance_metrics;
create policy mets_admin on public.performance_metrics for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists mets_own on public.performance_metrics;
create policy mets_own on public.performance_metrics for select to authenticated
  using (client_id = public.my_client_id() and platform = any (public.my_platforms()));

drop policy if exists access_admin on public.client_access;
create policy access_admin on public.client_access for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists access_own on public.client_access;
create policy access_own on public.client_access for select to authenticated
  using (user_id = auth.uid());

drop policy if exists logs_admin_read on public.activity_logs;
create policy logs_admin_read on public.activity_logs for select to authenticated using (public.is_admin());
drop policy if exists logs_admin_insert on public.activity_logs;
create policy logs_admin_insert on public.activity_logs for insert to authenticated with check (public.is_admin());

-- =====================================================================
-- Make your first admin.
-- 1) Supabase → Authentication → Users → Add user → your email + password, tick "Auto Confirm User".
-- 2) Run:   select public.make_admin('you@example.com', 'Muhammad Anas');
-- This function can only be run from the SQL Editor, not from the website.
-- =====================================================================
create or replace function public.make_admin(admin_email text, admin_name text default 'Admin') returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  select id into uid from auth.users where lower(email) = lower(admin_email);
  if uid is null then
    raise exception 'No user with email %. Create it first in Authentication → Users.', admin_email;
  end if;
  insert into public.profiles (id, role, name) values (uid, 'admin', admin_name)
  on conflict (id) do update set role = 'admin', name = coalesce(public.profiles.name, excluded.name);
  return 'Admin ready: ' || admin_email;
end $$;
revoke execute on function public.make_admin(text, text) from public, anon, authenticated;
