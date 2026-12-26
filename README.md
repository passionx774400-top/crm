# MA Personal AI CRM

A complete, full-stack **Personal AI-Powered CRM & Productivity Management Application** built by preserving the exact visual identity of **MA Social CRM** (ink navy sidebar `#0f1322`, ultramarine `#2346d8` accent, neutral grey `#f3f4f6` canvas, white elevated cards, `Inter Tight` + `Inter` typography, and responsive mobile bottom navigation + FAB).

---

## Features

- **Dashboard**: Time-of-day greeting, live timezone-aware clock, pending/completed/overdue task counters, daily productivity percentage, Today's Tasks with inline actions, Upcoming Reminders, Today's Schedule, Recent Notes, and a 7-day Chart.js completion trend.
- **Task Management**: Full CRUD with priority (`High`, `Medium`, `Low`), category, status (`Pending`, `In Progress`, `Completed`, `Overdue`, `Cancelled`), notes, filters, sorting, and all 5 required action buttons (**Complete**, **Snooze**, **Reschedule**, **Edit**, **Delete**).
- **Smart Reminder System**: One-time and recurring reminders (`Daily`, `Weekly`, `Monthly`, `Custom` weekdays/intervals), backend scheduler loop with Server-Sent Events (SSE), Web Audio API notification chime, Browser Push Notifications, duplicate prevention, snooze, and completion.
- **Notes Management**: Rich-text formatting toolbar, pin/unpin, categories, tags, full-text search, timestamps, and AI/voice note creation.
- **Smart Schedule & Calendar**: Daily, Weekly, and Monthly calendar views combining appointments, meetings, personal activities, and scheduled tasks with automatic linked reminders.
- **Automatic Daily Diary**: Automatically logs every real CRM action (task created/completed/edited/rescheduled/deleted, reminders, notes, schedule events, AI actions) plus clearly tagged manual entries, Daily/Weekly/Monthly history, search/filter, and AI-generated daily & weekly summaries.
- **Gemini AI Assistant & Function Calling**: Built with the official `@google/genai` SDK (`gemini-2.5-flash` default). Executes 18 structured backend database tools with confirmation cards for destructive/bulk/multi-event actions, full conversation persistence, and AI action logs.
- **Voice-Controlled AI Agent**: Microphone recording via Web Speech API (STT), live transcript bar, Stop/Cancel controls, and spoken AI responses via SpeechSynthesis (TTS).
- **Multilingual Support**: Understands and responds in **English**, **Urdu (اردو)**, and **Roman Urdu** with timezone-aware relative date/time resolution.
- **AI Productivity Analysis**: Real database metrics, 14-day trend charts, and AI-generated Daily & Weekly productivity reports with suggested priorities and tomorrow's recommendations.
- **Settings & Backup**: Secure server-side Gemini API key configuration + live connection test, notification/sound/voice preferences, timezone, theme (Light source default / Dark), full JSON export, and backup restore.

---

## Project Structure

```text
personal-ai-crm/
├── server/
│   ├── index.js        # Express server & static hosting
│   ├── db.js           # SQLite (node:sqlite) schema, indexes & helpers
│   ├── utils.js        # Timezone math, HTML sanitization, auto-diary logger
│   ├── services.js     # Validated CRUD & business logic shared by API & AI
│   ├── scheduler.js    # Backend reminder scheduler + SSE real-time stream
│   ├── ai.js           # @google/genai integration, 18 tools & confirmations
│   └── routes.js       # REST API endpoints with Zod validation
├── public/
│   ├── index.html      # App shell matching source design
│   ├── css/styles.css  # Preserved MA Social CRM design tokens & responsive UI
│   ├── icons/          # Preserved brand icons from source project
│   └── js/
│       ├── core.js     # API client, icons, modals, toasts, sound, SSE
│       ├── modals.js   # Task, Snooze, Reschedule, Reminder, Note, Event modals
│       ├── views.js    # Dashboard, Tasks, Reminders, Notes, Schedule, Diary, Productivity, Settings
│       ├── ai-voice.js # Gemini AI chat UI & Voice-Controlled Agent
│       └── app.js      # Router, live clock, action dispatcher
├── data/               # SQLite database file (created automatically)
├── .env.example        # Environment variables template
└── package.json
```

---

## Quick Start

### Prerequisites
- **Node.js >= 22.5.0** (uses built-in `node:sqlite`, zero native compilation required)

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Copy `.env.example` to `.env` and add your Gemini API key:
```bash
cp .env.example .env
```

Edit `.env`:
```env
PORT=3000
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-2.5-flash
DEFAULT_TIMEZONE=Asia/Karachi
DEFAULT_USER_NAME=Muhammad Anas
DEFAULT_CRM_NAME=MA Personal CRM
DB_PATH=./data/crm.sqlite
```

> **Tip:** You can also enter and test your `GEMINI_API_KEY` directly inside the app under **Settings → Gemini AI Configuration**. It is saved securely to `.env` on the backend and is **never** exposed to the browser or stored in `localStorage`.

### 3. Run the application
```bash
npm start
```

Open **http://localhost:3000** in Chrome or Edge (recommended for full Web Speech API voice support).

---

## Deployment on Vercel + Supabase PostgreSQL

This project is pre-configured for **Vercel Serverless Functions** (`vercel.json` + `api/index.js`) with **Supabase PostgreSQL** (`@supabase/supabase-js`):

1. **Run the Safe Non-Destructive SQL Schema in Supabase**:
   - Open your Supabase project (`https://thzhirfgodrsvvhzeecn.supabase.co`) → **SQL Editor → New Query**.
   - Paste and run `supabase/personal_crm_schema.sql`.
   - All tables use a dedicated `pcrm_` prefix with `CREATE TABLE IF NOT EXISTS`, so existing business tables and Storage buckets are never touched.
2. **Add Environment Variables in Vercel** (*Project → Settings → Environment Variables*):
   - `SUPABASE_URL` = `https://thzhirfgodrsvvhzeecn.supabase.co`
   - `SUPABASE_SECRET_KEY` = *(your rotated secret key — server-side only)*
   - `NEXT_PUBLIC_SUPABASE_URL` = `https://thzhirfgodrsvvhzeecn.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = *(your publishable key)*
   - `GEMINI_API_KEY` = *(your Google Gemini API key — server-side only)*
3. **Redeploy on Vercel** and verify `https://YOUR-SITE.vercel.app/api/health` returns `"ok": true` and `"database": "supabase"`.
