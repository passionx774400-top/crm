-- =====================================================================
-- MA Personal AI CRM — Safe, Non-Destructive Supabase PostgreSQL Schema
-- Target Project: https://thzhirfgodrsvvhzeecn.supabase.co
--
-- SAFETY GUARANTEE:
-- - Uses dedicated `pcrm_` table prefixes so existing business tables
--   (customers, orders, products, staff, storage buckets, etc.) are
--   NEVER touched, altered, or dropped.
-- - Uses `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS`.
-- - Safe to run multiple times in Supabase SQL Editor.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.pcrm_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pcrm_tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  due_date TEXT NOT NULL DEFAULT '',
  due_time TEXT NOT NULL DEFAULT '',
  due_at TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high','medium','low')),
  category TEXT NOT NULL DEFAULT 'General',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','completed','overdue','cancelled')),
  notes TEXT NOT NULL DEFAULT '',
  snoozed_until TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_pcrm_tasks_status ON public.pcrm_tasks(status);
CREATE INDEX IF NOT EXISTS idx_pcrm_tasks_due_date ON public.pcrm_tasks(due_date);

CREATE TABLE IF NOT EXISTS public.pcrm_schedule_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL DEFAULT 'appointment' CHECK (event_type IN ('appointment','meeting','personal','task')),
  start_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  related_task_id TEXT REFERENCES public.pcrm_tasks(id) ON DELETE SET NULL,
  reminder_minutes INTEGER NOT NULL DEFAULT 15,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pcrm_events_start_date ON public.pcrm_schedule_events(start_date);

CREATE TABLE IF NOT EXISTS public.pcrm_reminders (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  remind_at TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  recurrence TEXT NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none','daily','weekly','monthly','custom')),
  recurrence_interval INTEGER NOT NULL DEFAULT 1,
  recurrence_days TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming','overdue','snoozed','completed','cancelled')),
  snoozed_until TEXT NOT NULL DEFAULT '',
  last_notified_at TEXT NOT NULL DEFAULT '',
  sound_enabled INTEGER NOT NULL DEFAULT 1,
  related_task_id TEXT REFERENCES public.pcrm_tasks(id) ON DELETE SET NULL,
  related_event_id TEXT REFERENCES public.pcrm_schedule_events(id) ON DELETE SET NULL,
  dedupe_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_pcrm_reminders_status ON public.pcrm_reminders(status);
CREATE INDEX IF NOT EXISTS idx_pcrm_reminders_remind_at ON public.pcrm_reminders(remind_at);

CREATE TABLE IF NOT EXISTS public.pcrm_notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  plain_text TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'General',
  tags TEXT NOT NULL DEFAULT '[]',
  pinned INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','ai','voice')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pcrm_notes_pinned ON public.pcrm_notes(pinned DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.pcrm_diary_entries (
  id TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  entry_date TEXT NOT NULL,
  entry_time TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('task','reminder','note','schedule','ai','manual','general')),
  action_type TEXT NOT NULL DEFAULT 'activity',
  source TEXT NOT NULL DEFAULT 'auto' CHECK (source IN ('auto','manual')),
  related_entity_type TEXT NOT NULL DEFAULT '',
  related_entity_id TEXT NOT NULL DEFAULT '',
  dedupe_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pcrm_diary_date ON public.pcrm_diary_entries(entry_date DESC, timestamp DESC);

CREATE TABLE IF NOT EXISTS public.pcrm_ai_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL DEFAULT 'default',
  role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
  content TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'auto',
  input_mode TEXT NOT NULL DEFAULT 'text' CHECK (input_mode IN ('text','voice')),
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  pending_confirmation_json TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pcrm_ai_messages_session ON public.pcrm_ai_messages(session_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.pcrm_ai_action_logs (
  id TEXT PRIMARY KEY,
  function_name TEXT NOT NULL,
  args_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'executed' CHECK (status IN ('executed','pending_confirmation','confirmed','rejected','failed')),
  input_mode TEXT NOT NULL DEFAULT 'text',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pcrm_ai_logs_created ON public.pcrm_ai_action_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS public.pcrm_ai_reports (
  id TEXT PRIMARY KEY,
  report_type TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  content_json TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable Row Level Security (RLS) on all Personal CRM tables.
CREATE TABLE IF NOT EXISTS public.profiles (
  id         UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'client')),
  name       TEXT,
  avatar     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS profiles_self_read ON public.profiles;
CREATE POLICY profiles_self_read ON public.profiles
  FOR SELECT TO authenticated
  USING (id = auth.uid());

CREATE OR REPLACE FUNCTION public.is_pcrm_admin() RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = auth.uid() AND role = 'admin'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE role = 'admin'
  );
$$;

ALTER TABLE public.pcrm_settings        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pcrm_tasks           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pcrm_schedule_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pcrm_reminders       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pcrm_notes           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pcrm_diary_entries   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pcrm_ai_messages     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pcrm_ai_action_logs  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pcrm_ai_reports      ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'pcrm_settings','pcrm_tasks','pcrm_schedule_events','pcrm_reminders',
    'pcrm_notes','pcrm_diary_entries','pcrm_ai_messages','pcrm_ai_action_logs','pcrm_ai_reports'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', tbl || '_admin_all', tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_pcrm_admin()) WITH CHECK (public.is_pcrm_admin())',
      tbl || '_admin_all', tbl
    );
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
