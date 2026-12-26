# Update 2: platform-wise reels, aligned platform selector, faster start-up (8 Dec 2026)

**No database migration is needed for this update.** (004 from the previous update is still required.)

## Files to replace
`index.html` and the identical `api/index.html`. Nothing else changed.

## 1. Monthly report: reels per platform + unique total
The *Client monthly report* now has a **Reels Published** box: one line per platform that has reels (highest first), then **Total Unique Reels Published**. Example from the brief (tested): Instagram 5, Facebook 4, YouTube 2, TikTok 1, unique total 7.
- One activity published on Instagram + Facebook counts 1 on each platform and 1 in the unique total.
- Two separate activities (one Instagram, one Facebook) count 1 on each platform and 2 in the unique total.
- The unique total is never the sum of the platform lines; it counts each activity once. Platforms are read from the data, nothing is hard-coded. The box is hidden when there are no reels. Same layout on screen, in the PDF and in the client portal; still one A4 page.
- "Reels" means the **Reel** content type. YouTube *Shorts* and TikTok videos are different content types and stay under Videos. (If you want Shorts counted as reels, that is a one-line change.)
- Records saved before the multi-platform update cannot be recognised as the same reel and are counted as separate activities.

## 2. Platform selector alignment
Add/Edit activity and Add/Edit client now use the same grid: equal-width chips, every logo 30 × 30 px directly left of its own name, text centred on the logo, identical spacing, fixed platform order (Facebook, Instagram, TikTok, YouTube, LinkedIn, X, Other), no shifting when ticked, 3 per row on desktop and 2 on phones. The existing logos are unchanged.

## 3. Speed — what was actually slow, and what changed
Measured first (20 000 activities + 20 000 metric rows, 40 clients): every screen renders in 20–160 ms, and the database rules (RLS) and indexes were already fine (about 120 ms to read a 20 000-row table as admin or client, on a local Postgres 16 test copy of your schema). So screen rendering and the database were **not** the cause. The cost was start-up: a chain of about 10 requests one after another, some repeated or unused.

| Change | Effect |
|---|---|
| The database library now downloads while `/api/config` is being fetched (it used to wait for it). | about 1 round trip |
| Settings (they include the logo and icon images) were downloaded twice at sign-in; now once. | 1 request + the image data |
| Sign-in used a separate "who am I" network call; it now uses the session already on the device. | 1 request |
| Profile check, client check and the data load now run together instead of one after the other. | about 1 round trip |
| The audit log (up to 3 000 rows) was downloaded at every start-up although only the Audit tab shows it; it now loads when you open that tab (with a loading placeholder). | 3 requests + payload |
| A fixed 280 ms wait before the first screen was removed; the PDF library is fetched 3 s after the screen is up instead of competing with start-up. | about 0.3 s |
| Several audit entries from one save (e.g. 3 platforms × 2 content types) go in one request instead of one each. | 7 requests → 2 for that save |
| Large tables are fetched 6 pages at a time instead of 4. | faster on big accounts |

Result in a simulated cloud session (120 ms per request, same data both versions): first admin screen **median 881 ms → 542 ms (-38 %)**; data finished loading at 250 ms instead of 611 ms. The saving is a fixed number of round trips, so it is larger on a slower connection.

## Not changed on purpose
- Loading only "the current month" of activities first. All reports, history, analytics and counts read the full history in the browser; a partial load would risk wrong numbers. With 20 000+ activities the remaining cost is downloading them (about 1 request per 1 000 rows); say so if you reach that size and I will add on-demand loading.
- Row-level security and indexes: tested, no benefit from changing them, so they are untouched.

## Tested
Both brief examples and the mixed scenario through the real form; 300 randomised multi-platform scenarios checked against an independent calculation; logo size/centring/spacing/overlap measured with the real Font Awesome icons at desktop and phone width; client portal report, PDF and Excel; all older report types; every admin screen; no JavaScript errors. The cloud start-up path was tested against a stand-in for Supabase, **not** your real project: after deploying, sign in as admin and as a client once, and open the Audit tab.

---

# Update: multi-platform activities + short combined monthly report (7 Dec 2026)

## Files to replace / add
| File | What changed |
|---|---|
| `supabase/004_multi_platform_activities.sql` | **New. Run it once in Supabase → SQL Editor before deploying `index.html`.** Adds a nullable `group_id` column to `daily_activities`. Existing records are untouched and keep working. |
| `index.html` (and the identical `api/index.html`) | **Add / edit daily activity:** the single Platform dropdown is now platform checkboxes (only the client's own platforms, "Select all / none", one platform still works). One save creates one activity on every ticked platform. Editing an activity can add or remove platforms and content lines. Older single-platform records can be edited the same way. **Activity history, client page and platform page:** one entry per activity, showing every platform. Deleting an entry removes it from all its platforms. **Counting:** combined totals count a multi-platform activity once; per-platform numbers still show it on each platform. **Reports → *Client monthly report* (new, now the default):** pick client + month → one short report with Facebook + Instagram (and any other platform with data) together; tiles only for figures that have recorded data (Reels, Posts, Stories, Videos, Other, Platforms Managed, Reach, Views, New followers, Likes, Comments, Shares, Engagement rate, Followers), plus two small per-platform tables when more than one platform has data. One-page A4 PDF. **Share with client** button (copy message, share/download the PDF, create login if none). **Client portal:** *View monthly report* and *Monthly report (PDF)* use the same report, built only from the platforms that login may see. |
| `README.md` | Setup step for 004, day-to-day table, notes. |

Unchanged: `api/*.js`, `sw.js`, `vercel.json`, `package.json`, `icons/`, `supabase/schema.sql`, `002`, `003`. The older report types (Individual, All clients, Platform-wise, Daily, Weekly, Monthly, Yearly, Custom) and the Excel export are kept; their activity totals now also count multi-platform activities once.

## Deploy order
1. Supabase → SQL Editor → run `supabase/004_multi_platform_activities.sql`.
2. Replace `index.html` and `api/index.html`, add the SQL file, update `README.md` → commit → Vercel deploys.
If you deploy `index.html` first, saving an activity shows "run supabase/004…" instead of saving.

## Tested here (demo mode, headless Chrome with stand-in PDF/Excel libraries)
One reel on Facebook + Instagram + YouTube saves as 3 rows in one group and counts as +1 reel in the client total; history shows one entry; edit adds/removes platforms and content lines; an older single-platform record becomes multi-platform; delete removes the whole group; combined report PDF is one A4 page; a client login with Facebook + Instagram only sees those two platforms in the on-screen report and PDF; all older report types still export PDF and Excel; every admin screen renders; no JavaScript errors.

## Not tested here
Your real Supabase project and Vercel deploy (not reachable from my workspace): the cloud save path (`group_id` column, per-platform screenshot copies) and client sign-in via Supabase. After deploying: add one activity on two platforms, check `daily_activities` has two rows with the same `group_id`, then sign in as a client and open *View monthly report*.

---

# Fix: "Only the admin can do this." when creating a client login (6 Dec 2026)

## Files to replace
| File | What changed |
|---|---|
| `api/admin.js` | The admin check now reads your profile with your own sign-in. Before, it used `SUPABASE_SECRET_KEY`, and a wrong key showed up as "Only the admin can do this.". Now the secret key is tested separately and its real problem is shown, with the fix: it was rejected by Supabase (wrong key or a different project), it is the publishable key, or it can't see your profile. |
| `api/_supa.js` | New `userRest()` helper. The publishable key (or a legacy anon key) put into `SUPABASE_SECRET_KEY` is detected. |

No database change. `index.html` is unchanged.

## Tested here
Stand-in Supabase server. With the old code, a publishable key, a key from another project, or a legacy anon key in `SUPABASE_SECRET_KEY` all gave "Only the admin can do this.". With the new code, each one shows its own message. A correct key creates the login, and a client account still gets "Only the admin can do this.".

---

# Fix: slow reload + "Could not find the table 'public.client_logins'" (5 Dec 2026, later)

## Files to replace
| File | What changed |
|---|---|
| `index.html` | A loading screen appears instantly and says which step is running. Fonts and icon styles no longer block the page. The Supabase library gets 15 s per CDN and falls back to a second CDN (unpkg). Database pages load in parallel. If startup takes longer than 30 s you get a message instead of a blank page. If the CDNs are down you get "Try again" instead of a silent demo mode. If the 003 database step hasn't been run, the admin can still sign in and sees a banner explaining it. Clients see "being updated", and the "access deactivated" message now actually stays on screen. |
| `sw.js` | CDN libraries and fonts are kept on the device after the first download, so reloads don't fetch them again. If the network hasn't answered in 5 s, the saved app page is shown. |
| `supabase/003_multi_project_logins.sql` | Ends with `notify pgrst, 'reload schema';` so the new tables are visible to the website right away. |

`api/admin.js` and `README.md` are unchanged since the multi-project update.

## Tested here
- **Slow CDN** (fonts, icons, libraries answering after 20 s): before the fix the screen stayed blank for 20.3 s; after it the loading screen shows at 0.1 s and the login at 0.3 s.
- **Cloud startup** (stand-in Supabase library, 150 ms per request, 2,500 records): reload shows the portal in 1.4 s. With jsDelivr hanging, the backup CDN is used. With both CDNs down, an error with Try again is shown.
- **003 not run:** the admin signs in and sees the banner. A client sees a friendly message.
- Earlier suites re-run: 39 UI checks pass; 003 re-runs cleanly on PostgreSQL.

---

# Update: one client login → multiple projects (5 Dec 2026)

One client = one email + one password = any number of assigned projects. ("Projects" are the clients you create under **Add Client**, e.g. "Mr Nobody".)

## Files to replace (same paths)
| File | What changed |
|---|---|
| `index.html` | **Client Access** form: no single "Client" dropdown any more. A project checklist (search when you have more than 5 projects, Select all / Clear, "2 of 4 projects selected"); each project you turn on shows its own platform toggles. Edit a login later to add or remove projects without creating a new account. Logins list shows every project with its platforms. Client page lists all logins that include that project. **Client portal:** a "Your projects" switcher (swipeable on phones) shows only the assigned projects; each project shows only its enabled platforms. Mobile layout for the new parts. Older demo data is converted automatically. |
| `api/admin.js` | `createClientLogin` / `updateClientLogin` / `deleteClientLogin` now work with one login + a list of projects. Refuses a second login for the same email. If anything fails while creating, the new account is rolled back. |
| `README.md` | Setup step for the new SQL file, updated security notes. |

## New file
| File | Purpose |
|---|---|
| `supabase/003_multi_project_logins.sql` | Tables `client_logins` (one row per email) and `client_login_projects` (one row per assigned project + its platforms). Moves your existing client logins over automatically (same email and password, nobody is re-invited). Rewrites the client Row Level Security rules for all tables and Storage: a client can only read projects assigned to their active login, and only the platforms enabled for each project. |

Unchanged: `sw.js`, `vercel.json`, `package.json`, `api/_supa.js`, `api/config.js`, `api/manifest.js`, `api/icon.js`, `icons/`, `supabase/schema.sql`, `supabase/002_tasks_reports_storage.sql`.

## Deploy order
1. Supabase → SQL Editor → run `supabase/003_multi_project_logins.sql`.
2. Replace `index.html`, `api/admin.js`, `README.md`, add `supabase/003_multi_project_logins.sql` in GitHub → commit → Vercel deploys.
Do both close together: between step 1 and 2, existing clients can still sign in but the old page can't read the new tables.

## Tested here
- **Database (PostgreSQL 16 with Supabase stand-ins):** schema → 002 → old-style logins → 003 run twice. Old logins moved correctly. A login with 2 projects sees exactly those 2 projects and only their enabled platforms (activities, performance, tasks, Storage files); can't insert/update/delete anything or change its own assignments; deactivated login and anonymous visitors see nothing; admin sees all. Removing a platform from a project, deleting a project, or deleting the user updates logins automatically. The assignment function can't be called from the browser.
- **API:** 19 checks with a fake Supabase — one account per email, edit adds/removes projects on the same account, validation, rollback, admin-only.
- **App (headless Chrome, desktop 1280px + phone 390px, demo mode):** 39 checks, no JavaScript errors — create a 2-project login, per-project platforms, duplicate email refused, edit add/remove projects, preview, client sign-in sees only assigned projects, project switching, old demo data conversion.

## Not tested here
Your real Supabase project and Vercel deploy (not reachable from my workspace), and the cloud sign-in path in a browser. After deploying: create a login with 2 projects, sign in as that client on your phone, and check that both projects (and nothing else) appear.
