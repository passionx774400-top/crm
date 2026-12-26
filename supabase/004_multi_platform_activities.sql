-- =====================================================================
-- MA Social CRM — migration 004: one daily activity on several platforms.
--
-- Each platform still gets its own row in daily_activities (so the existing client
-- permissions and per-platform reports keep working). Rows saved together from one
-- "Add daily activity" form share the same group_id, which the app uses to
--   * show them as ONE activity (with every platform),
--   * count the content ONCE in combined totals (e.g. one reel on Facebook + Instagram = 1 reel).
-- Existing rows keep group_id = null and behave exactly as before.
-- Safe to run more than once. Nothing is deleted or changed.
-- =====================================================================
alter table public.daily_activities add column if not exists group_id text;
create index if not exists daily_activities_group on public.daily_activities (group_id) where group_id is not null;
notify pgrst, 'reload schema';
