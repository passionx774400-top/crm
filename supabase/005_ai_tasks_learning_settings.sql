-- =====================================================================
-- MA Social CRM — migration 005: CRM customization, enhanced tasks & reminders,
-- daily learning journal, notes, and AI assistant logs.
--
-- Run AFTER schema.sql and 002..004 in Supabase -> SQL Editor -> New query -> Run.
-- Safe to re-run: only adds missing columns/tables and updates policies.
-- =====================================================================

-- ---------- 1. CRM theme & AI preferences in crm_settings ----------
alter table public.crm_settings add column if not exists primary_color text not null default '#2346d8';
alter table public.crm_settings add column if not exists secondary_color text not null default '#0f1322';
alter table public.crm_settings add column if not exists theme text not null default 'light';
alter table public.crm_settings add column if not exists timezone text not null default 'Asia/Karachi';
alter table public.crm_settings add column if not exists ai_voice_lang text not null default 'en-US';
alter table public.crm_settings add column if not exists ai_speak_replies boolean not null default true;

-- ---------- 2. Enhance existing tasks table for smart reminders & recurrence ----------
alter table public.tasks add column if not exists category text not null default 'General';
alter table public.tasks add column if not exists recurrence text not null default 'none';
alter table public.tasks add column if not exists recur_interval int not null default 1;
alter table public.tasks add column if not exists snoozed_until timestamptz;
alter table public.tasks add column if not exists source text not null default 'app';

do $$ begin
  alter table public.tasks add constraint tasks_recurrence_check check (recurrence in ('none', 'daily', 'weekly', 'monthly'));
exception when duplicate_object then null; end $$;

-- ---------- 3. Daily Learning Journal ----------
create table if not exists public.learning_entries (
  id          text primary key,
  date        date not null,
  title       text not null check (length(trim(title)) between 1 and 200),
  content     text not null default '',
  tags        text[] not null default '{}',
  source      text not null default 'app',
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  bigint,
  updated_at  bigint
);
create index if not exists learning_entries_date on public.learning_entries (date desc);

-- ---------- 4. Personal & CRM Notes ----------
create table if not exists public.notes (
  id          text primary key,
  title       text not null check (length(trim(title)) between 1 and 200),
  content     text not null default '',
  category    text not null default 'General',
  tags        text[] not null default '{}',
  pinned      boolean not null default false,
  source      text not null default 'app',
  created_by  uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  bigint,
  updated_at  bigint
);
create index if not exists notes_pinned_updated on public.notes (pinned desc, updated_at desc);

-- ---------- 5. AI Assistant History & Action Logs ----------
create table if not exists public.ai_messages (
  id          text primary key,
  role        text not null check (role in ('user', 'assistant')),
  content     text not null,
  input_mode  text not null default 'text',
  actions     jsonb not null default '[]'::jsonb,
  created_at  bigint
);
create index if not exists ai_messages_created on public.ai_messages (created_at desc);

create table if not exists public.ai_actions (
  id             text primary key,
  function_name  text not null,
  args           jsonb not null default '{}'::jsonb,
  status         text not null check (status in ('executed', 'failed', 'pending', 'confirmed', 'cancelled')),
  summary        text,
  created_at     bigint
);
create index if not exists ai_actions_created on public.ai_actions (created_at desc);

-- ---------- Row Level Security (admin-only for personal tasks, learning, notes, AI) ----------
alter table public.learning_entries enable row level security;
alter table public.notes            enable row level security;
alter table public.ai_messages      enable row level security;
alter table public.ai_actions       enable row level security;

drop policy if exists learning_admin on public.learning_entries;
create policy learning_admin on public.learning_entries for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists notes_admin on public.notes;
create policy notes_admin on public.notes for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists ai_messages_admin on public.ai_messages;
create policy ai_messages_admin on public.ai_messages for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists ai_actions_admin on public.ai_actions;
create policy ai_actions_admin on public.ai_actions for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
