# Personal Planning System

A **Vision → Year → Quarter → Month → Week → Day** planning app. Offline-first
PWA that installs on phone, iPad, and laptop, backed by **Supabase**
(Postgres + Auth) for sync and login.

**Live:** https://yapseng98.github.io/Personal-Planning/ · installable to the
home screen (Add to Home Screen on iOS, Install on Chrome).

See `CLAUDE.md` for architecture/workflow notes and `CHANGELOG.md` for a
running history of what shipped.

## What it does

- **Today** — a hero with the clock and an AI-drafted daily briefing (rule-
  based fallback if AI isn't configured), reminders banner, habits you swipe
  beside your year goals, time-blocked tasks (drag to reorder, schedule
  colours), and **Ask Planner**, a command bar that understands plain words
  (with AI on, it knows your whole planner). ▶ on a task opens **Focus mode**,
  a full-screen timer. A YouTube card can mirror the video you're watching
  (needs the optional Chrome extension, below).
- **Plan** — the current week day by day (drag tasks between days/columns),
  plus a month calendar view.
- **Board** — Jira-style project board (To Do / In Progress / Done columns,
  drag-and-drop) with a projects overview strip and per-project stats.
- **Goals** — the full Vision→Week hierarchy, with four number cards, vision
  cards, tidy goal tiles and a **Map** of what rolls up into what. Progress
  **rolls up automatically** (completing a task moves its week goal, which
  averages up to month → quarter → year), or you set a goal's progress yourself.
- **Habits** — daily/weekly targets with streaks; a per-habit detail page
  with full history, a calendar heatmap, and an AI insight.
- **Reviews** — daily / weekly / monthly / yearly, pre-filled with your stats
  so you reflect instead of re-typing; mood + energy, AI-drafted summaries.
- **Sketches** — freehand drawing or typed notes, organized into folders.
  Anything in a note that could run as code is removed before it is shown.
- **Analytics** — task completion, habit consistency, mood/energy trend, and
  stat tiles, all from data you already log.
- **Search** — Cmd/Ctrl+K, searches tasks, goals, habits, sketches, folders
  and projects.
- **Recurring tasks** — daily, weekly, monthly, every weekday and custom
  repeats, one row per occurrence, full history kept.
- **Reminders** — also while the app is closed (web push).
- **The Lumen look** (2026-12-28) — dark or light with one Ion accent (a new
  device follows its own theme; a device that used one of the old dark looks
  keeps Dark), the day's numbers in one panel, Today's tasks on the first
  screen of a phone, the clock in its own column, the + in the phone's tab
  bar; fonts are bundled, so it looks the same offline. Taps are at least
  44px and text at least 12px, with three small targets excepted, each with a
  full-size way to the same thing (a habit's year-heatmap days, schedule
  blocks under 55 minutes, month-calendar days on a 320px phone), plus the
  paper text drawn on a Sketches folder cover. On a laptop, Plan's week is
  day columns; the hour-grid week comes in a later round.
- **Quick apps** — Daily Brief, the Knowledge Base, BizTrack and Trading Hub
  open in a resizable pop-up window (Linked apps in the menu, or More on a
  phone); tasks taken in the Daily Brief land in the Planner, marked "From
  Daily Brief" (by their source or their footer line). Study sessions Knowledge adds carry a "Knowledge · 2/4" badge (parts done, out of
  the distinct parts linked to that plan) and an
  **Open in Knowledge** button, and `#/task/<id>` (with `?focus=1`) opens one
  task. The rules for linked apps are in `docs/linking-contract.md`.
- **Settings** — dark, light or the device's theme, language
  (EN/中文), quick apps, AI proxy URL and a connection test, YouTube tabs on
  Today (with the extension download), change password, sync status,
  **Backup** (download everything in one file, restore from a backup) and
  **Recently deleted**.

Once it has loaded on a device, the app works **offline** (writes queue
locally in IndexedDB via Dexie) and **syncs** to Supabase when online — same
account across devices. Two devices editing the same item are merged field
by field: each field keeps its latest edit, and a task's steps and timer
sessions merge item by item. Known gap (2026-12-23): opening the Money
Tracker on the same site can clear the Planner's offline copy on that
device (a fix is planned in the Money Tracker).

## Layout

| Folder | What it is |
|---|---|
| `frontend/` | React + TypeScript PWA (Vite). UI reads/writes IndexedDB (Dexie); an outbox sync engine pushes/pulls to Supabase. |
| `supabase/schema.sql` | Full Postgres schema — tables, RLS policies, and the `sync_push`/`sync_pull`/`recalc_goal` functions the frontend calls. Paste-and-run in the Supabase SQL Editor (idempotent). |
| `ai-proxy/` | Optional Cloudflare Worker proxying AI calls (briefings, review drafts, habit insights, Ask Planner). Version 2 answers only the owner's signed-in account (its `README.md` has the deploy steps); the frontend works fine without it, just without those features. |
| `extension/` | Optional Chrome extension ("Planner Now Playing") that shows the YouTube video you're watching on Today. Load it unpacked from a folder that stays put. |
| `docs/` | `design-guide.md` (the look, direction B) and `linking-contract.md` (how other apps add tasks to the Planner). |
| `deploy/` | `publish.sh` — build + publish to GitHub Pages. |
| `servicenow/` | Legacy — the original backend, replaced by Supabase in September 2026. Kept for history only, not live. |

## Run the frontend

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
```

You'll need `frontend/.env.local` (gitignored) with your own Supabase
project's URL + anon key:

```
VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<your-anon-key>
```

From the login screen, two ways in:

- **Explore offline with sample data** — no account needed; seeds demo
  tasks/habits/goals into the local store. Fully offline, no Supabase config
  required either.
- **Create an account / Sign in** — pick any username + password. Login is
  username-only under the hood (a deterministic "shadow email" maps it to
  Supabase Auth, which is email-native) — you never see or need a real email.

## Backend (Supabase)

Set up once by pasting `supabase/schema.sql` into your project's SQL Editor
and running it — it creates every table, enables Row-Level Security
(`user_id = auth.uid()` is the actual multi-tenant boundary), and defines the
`sync_push`/`sync_pull`/`recalc_goal` functions the frontend calls via
`supabase.rpc(...)`. Safe to re-run the whole file any time (every statement
is guarded).

A database trigger auto-confirms new signups (works around Supabase's
low-volume default email rate limit) and creates the matching `profiles` row
— no `service_role` key is used anywhere in this app.

## Deploy

```bash
./deploy/publish.sh   # builds with the /Personal-Planning/ base path and pushes to GitHub Pages
```

GitHub Pages serves the root of `main` directly (no Actions workflow, no
gh-pages branch) — the script builds, copies `frontend/dist/` to the repo
root, commits, and pushes. This only publishes the frontend; a Supabase
schema change is a separate step (see above).

## Tests

```bash
cd frontend
npm run build        # type check and build
npm run lint         # oxlint
npm run test:sql     # supabase/schema.sql against a local Postgres: RLS, sync, the SQL bundle
npm run test:push    # the reminder push path
node ../ai-proxy/test.mjs   # the AI Worker
```

## Status

Actively developed. See `CHANGELOG.md` for what has shipped (newest:
2026-12-30). The database update (`supabase/schema.sql`, version 1: database
version check, task source, AI memory) ran on the live database on
2026-12-21.
