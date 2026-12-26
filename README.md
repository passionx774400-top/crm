# MA Social CRM (Upgraded with Gemini AI)

A social media & personal productivity CRM. Preserves all original client, daily activity, performance, reporting, analytics, audit log, and client portal features, upgraded with:

- **Gemini AI Voice Assistant (`/api/ai`)**: Natural-language & voice commands (English, Urdu, Hindi, Roman Urdu) using `@google/genai` (`gemini-2.5-flash`) with structured function calling to manage tasks, reminders, daily learning, notes, clients, and activities.
- **Tasks & Reminders (`#tasks`)**: Create, edit, complete, snooze, and delete tasks with priorities, client links, recurring schedules (`daily`, `weekly`, `monthly`), browser notifications, and sound chimes.
- **Daily Learning Journal & Notes (`#learning`)**: Log daily learning, search past entries, pin notes, and generate AI weekly/monthly learning summaries.
- **Settings & Customization (`#settings`)**: Edit CRM name, primary & sidebar colors, light/dark/system theme, admin profile/email/password, voice language, timezone, notifications, and JSON backup/restore.

## Quick Start (Local)

1. Copy `.env.example` to `.env` and add your `GEMINI_API_KEY`:
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-2.5-flash
   ```
2. Install dependencies and start:
   ```bash
   npm install
   npm start
   ```
3. Open `http://localhost:3000` (demo admin login: `admin` / `admin123` unless Supabase is configured).

## Cloud Mode (Supabase + Vercel)

If using Supabase, also run `supabase/005_ai_tasks_learning_settings.sql` in **Supabase → SQL Editor** after `schema.sql` and `002`–`004`, and add `GEMINI_API_KEY` to **Vercel → Settings → Environment Variables** (never expose it in frontend code).

---

# Original Setup & Reference

A social media management CRM. The admin records daily work for each client and platform. Weekly, monthly and yearly reports are calculated automatically, and clients get a read-only portal that shows only the platforms they're allowed to see.

- **Front end:** `index.html` (one file, no build step) + `sw.js` (installable app / PWA)
- **Server:** Vercel serverless functions in `/api` (no npm packages needed)
- **Database + login:** Supabase (PostgreSQL + Supabase Auth + Row Level Security)

If the database isn't connected yet, the site runs in **demo mode** (`admin` / `admin123`). In demo mode the data stays only in that browser.

---

## Setup (about 20 minutes)

Your Supabase project: `https://wzreyqbjlxpzmchxwafq.supabase.co`

### 1. Supabase database
1. Open your project → **SQL Editor → New query**. Paste everything from `supabase/schema.sql` and click **Run**.
2. New query again: paste everything from `supabase/002_tasks_reports_storage.sql` and click **Run**. This adds social accounts, tasks & reminders, saved reports, the uploaded-files register and the 4 private Storage buckets with their access rules.
3. New query again: paste everything from `supabase/003_multi_project_logins.sql` and click **Run**. This lets one client login (one email + password) see several projects. Existing client logins are moved over automatically.
4. New query again: paste everything from `supabase/004_multi_platform_activities.sql` and click **Run**. This lets one daily activity cover several platforms (adds one column; nothing is changed or deleted).
   All four files are safe to run again. If you ever re-run `schema.sql` or `002`, run `003` again afterwards.
5. Open **Authentication → Users → Add user → Create new user**. Enter *your* admin email and password, and tick **Auto Confirm User**.
6. Back in **SQL Editor**, run this with your own email and name:
   ```sql
   select public.make_admin('you@example.com', 'Muhammad Anas');
   ```
7. **Authentication → Providers → Email:** turn **off** "Allow new users to sign up". You create client logins from inside the CRM.
8. **Authentication → URL Configuration** (needed for password-reset emails):
   - **Site URL:** your Vercel address, e.g. `https://ma-social-crm.vercel.app`
   - **Redirect URLs:** add `https://ma-social-crm.vercel.app/**` (and your own domain later, if you add one).
9. Optional but recommended: **Authentication → Emails → SMTP Settings**. Supabase's built-in email sender only sends a few emails per hour. Add your own SMTP (Gmail / Brevo / Resend) so reset emails always arrive.

### 2. GitHub
Replace the changed files listed in **CHANGES.md** (or upload the whole project to a **private** repository). Commit.
Never upload a `.env` file containing a secret key.

### 3. Vercel
1. **Add New → Project** → import the GitHub repository. Framework Preset: **Other**. Leave the build command and output directory empty.
2. **Settings → Environment Variables**. Add these for Production and Preview:

| Name | Value | Secret? |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://wzreyqbjlxpzmchxwafq.supabase.co` | No (public) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_c9xUuHp7eReG0frhBL0N6Q_mRYqhT4S` | No (public) |
| `SUPABASE_SECRET_KEY` | Supabase → Project Settings → API Keys → **Secret keys** → `sb_secret_…` | **Yes**, Vercel only |

   - The first two are enough for the CRM to run in cloud mode (admin login, all records, reports, uploads).
   - `SUPABASE_SECRET_KEY` is needed only for **Client Access** (creating / changing / deleting client logins) and for changing the admin login email. It stays on the server in `/api/admin` and is never sent to a browser. Without it, those buttons show a clear message.
   - Older names (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) still work.
3. Click **Deploy**. If you add or change variables later: **Deployments → … → Redeploy**.

### 4. Check the database connection
1. Open `https://YOUR-SITE.vercel.app/api/config`. You should see `"configured":true` and `"adminApi":true`. It must **never** show an `sb_secret_` value.
2. Open the site. The login box asks for **Email** (not "Email or username") and shows **Forgot your password?**. In the sidebar footer: "Connected to your database." (Demo mode would say otherwise.)
3. Sign in with the admin email from step 1.4. Add a test activity with a screenshot, then:
   - Supabase → **Table Editor → daily_activities**: the row is there.
   - **Storage → post-images → <client id> → <platform>**: the screenshot is there.
   - Refresh the browser, open the site on your phone: the record is still there.
4. In Supabase → **SQL Editor**, run `select id, public from storage.buckets;`. You should see 4 buckets, all with `public = false`.

---
## Day-to-day use
| Task | Where |
|---|---|
| Add / edit / delete a client, with logo and platforms | Sidebar → **Add Client** |
| Create a client login with **one or more projects**; change its **email & password**; add / remove projects; choose visible platforms per project; activate/deactivate | Sidebar → **Client Access** → *Create client login* / *Edit login* |
| Change **your own** admin email & password | Profile (top right) → **Change email & password** |
| Record daily work — tick **one or several platforms** for the same content (e.g. one reel on Facebook + Instagram + YouTube) | **Add Daily Activity** (on phones, the blue button) |
| Reach, views, followers, etc. | Dashboard → **Performance** tab, or inside a client/platform |
| Short one-page **Client monthly report** (all of a client's platforms in one PDF), plus the detailed PDF / Excel reports | Dashboard → **Reports** tab → *Client monthly report*, then **Download PDF** or **Share with client**. Clients open and download their own monthly report from their portal (**View monthly report**). |
| CRM logo, name and app icon | Profile → **Change CRM logo** / **Change CRM app icon** |

After you create or change a client login, a **Login details** box shows the website, email and password so you can copy and send them to the client.

## Install as an app
- **iPhone:** Safari → Share → **Add to Home Screen**
- **Android:** Chrome → ⋮ → **Install app**
- **Desktop:** Chrome or Edge → install icon in the address bar

When you change the app icon, the version number goes up (`/api/icon?v=N`, `/api/manifest?v=N`, cache `macrm-shell-vN`), so browsers don't keep the old icon.
- **iPhone:** remove the app from the Home Screen and add it again; iOS saves the icon only once.
- **Android and desktop:** the icon updates on a later launch (usually within a day).

## Security summary
- Passwords are stored by Supabase Auth (hashed). The CRM never stores them itself.
- The secret key (`SUPABASE_SECRET_KEY`) exists only in Vercel environment variables. Only `/api/admin` uses it, and only after checking that the caller is the admin. `/api/config` refuses to start cloud mode if a secret key is put into the public variable by mistake.
- Password reset: **Forgot your password?** on the login screen sends a Supabase reset email. The link opens the CRM and asks for a new password.
- Row Level Security in the database:
  - **Admin:** full access.
  - **Client:** one login (one email + password) can be given any number of projects. Read-only access to those projects only, and only to the platforms you enabled for each project. A project that isn't assigned to the login is never returned by the database.
  - **Deactivated client:** sees nothing and is also blocked from signing in.
  - **Audit log:** can be added to and read, never edited or deleted.
  - **Storage:** all 4 buckets are private. The admin has full access. A client can only open files in their own folder, and post images / reports only for the platforms you enabled. Files open through signed links that expire after 1 hour.
- Overlapping performance periods for the same client and platform are refused by the database, so nothing is counted twice.

## Files
```
index.html              the whole app (UI + logic)
sw.js                   service worker (offline shell, versioned cache)
vercel.json             headers / caching
package.json            Node version for the API functions (no dependencies)
api/config.js           gives the browser the public Supabase URL + publishable key
api/admin.js            admin-only: create / change / delete client logins, change admin email
api/manifest.js         web app manifest with the current name + icon version
api/icon.js             current app icon (PNG)
api/_supa.js            shared helpers (not an endpoint)
icons/                  default icons (used until you upload your own)
supabase/schema.sql     tables, security rules, make_admin()
supabase/002_tasks_reports_storage.sql   social accounts, tasks, reports, files, Storage buckets + rules
supabase/003_multi_project_logins.sql    one client login → many projects (client_logins, client_login_projects + rules)
supabase/004_multi_platform_activities.sql   group_id column: one activity on several platforms
```

## Notes and limits
- **Multi-platform activities:** each platform keeps its own row (so client permissions and per-platform numbers stay exact). Rows saved together share a `group_id`; the CRM shows them as one activity and counts the content once in combined totals (one reel on Facebook + Instagram = 1 reel in the client total, 1 on each platform). Records saved before this update have no `group_id` and count exactly as before — they are not merged automatically. Open one and tick more platforms to turn it into a multi-platform activity.
- **Images:** proof screenshots go to Supabase Storage (`post-images`). Screenshots saved before this update stay in the database and still open normally. Logos and profile pictures are small and stay in the database.
- **Reports:** every PDF / Excel report the admin exports is also saved to Storage (`report-files`) and listed in the `reports` table, so past reports are kept. Reports can always be recreated from the saved daily records.
- **Tables without screens yet:** `tasks` (tasks & reminders), `social_accounts` (page handles / URLs) and the `client-documents` bucket are ready in the database with security rules, but the current CRM has no screen for them. Adding those screens would be a design change, so it was left out.
- **Data loading:** the app loads all records after login and calculates in the browser. That's fast for thousands of records; much larger volumes would need server-side summaries later.
- **CDN libraries:** PDF (jsPDF), Excel (SheetJS), charts (Chart.js), platform logos (Font Awesome) and the Supabase client load from cdnjs / jsDelivr.
