# CLAUDE.md

Guidance for Claude Code working in this repo. Personal single-user project
(owner: YC) — no team, no reviewers, optimize for shipping fast and safely,
not for process.

## What this is

A Vision → Year → Quarter → Month → Week → Day planning PWA. Offline-first:
UI reads/writes IndexedDB (Dexie) directly; a sync engine pushes/pulls to the
backend in the background. Live at https://yapseng98.github.io/Personal-Planning/
(installable — Add to Home Screen / Install on Chrome).

**Backend is Supabase** (project `rleqtargnhpsojfpegtf`), migrated from
ServiceNow in September 2026. `servicenow/` is kept in the repo for history
only — it is not live and should not be treated as current architecture.

## Layout

| Path | What it is |
|---|---|
| `frontend/` | React + TypeScript PWA (Vite). `src/db/db.ts` (Dexie schema, outbox, `patchAndQueue`), `src/sync/engine.ts` (push/pull orchestration), `src/sync/fields.ts` (which fields sync, change diffing), `src/sync/api.ts`+`supabase.ts` (Supabase client/auth), `src/lib/pwaUpdate.ts`+`public/sw-handoff.js` (how new versions reach devices), `src/styles/tokens.css`+`app.css` (design system), `src/components/Icon.tsx` (icon set), `src/lib/command.ts`+`components/AskBar.tsx` (Today's "Ask Planner" command bar: rule-based commands, every change undoable) + `src/lib/askAi.ts` (its AI: a summary of the whole planner cut to the proxy's ~8,000-char prompt limit — `ai-proxy/worker.js` — and the changes it may propose; new kinds of change go there, each with an undo), `src/lib/focus.ts`+`components/FocusMode.tsx` (full-screen focus timer / Pomodoro on top of `lib/timer.ts`), `src/lib/folders.ts` (`compareNames`: the one natural, locale-aware name order — use it for any list sorted by name), `src/lib/backup.ts` (Settings → Download a backup), `src/lib/escape.ts` (`useEscape`: Escape closes the top layer only — every sheet / pop-up / dropdown uses it, never its own Escape listener, or one Escape closes two layers; skips IME typing), `src/lib/scroll.ts` (which element scrolls the page — the Vision window on computers, the page on phones; use it instead of `window.scrollY`/`scrollTo`), `src/lib/keyboard.ts` (phones: the visible area above the on-screen keyboard as `--vvt`/`--vvh`; every `.sheet-backdrop` sits in it on touch screens, so a sheet rises above the keyboard — iOS left it underneath), `src/lib/today.ts` (`useToday`: today's date that turns over at midnight and on coming back — use it, not `todayStr()` in render, on any screen that shows "today"), `components/PageGuard.tsx` (a page that fails to draw shows a card; the menu keeps working). Shell (2026-11-29, the pro layout): `AppBar` (the bar along the top of the window: Search ⌘K, sync, New task — the desktop + button is gone; the page's name joins it once you scroll; it overlays each page's header row, so `.greet`/`.page-head` keep `--ab-w` free on the right), `useNavPill` (one pill slides to the current page on the menu and the phone's tab bar), the phone's 5 tabs + More (`TABS`/`MORE`; the 5th tab shows the More page you're on). Today: header card = greeting, `HeroClock` (its bars follow the video), `HeroVideoSlot` (the Today video / Now Playing — the player floats over it, `VideoPlayer` clips it to the window and under the bar), briefing, `AskBar`; then `Kpis` (Today ring, Next up + Focus, streak, last 7 days vs the 7 before), tasks (By time — the default, read-only order — / My order / By priority; overdue is one line until Review), `components/DaySchedule.tsx` (the day's time blocks on an hour grid, now-line, a block opens its task); under the number cards one row half and half (`.ga-split`, ~250px — the owner: "left is habit right is goal", "make it small abit"): `components/HabitCarousel.tsx` (habits as cards you swipe through — drag / flick / trackpad / ← → / arrows on hover / dots, a loop, tap the middle ring to log, a side card to bring it over, the name for its page; the faint outer cards are pictures, not buttons) and `components/Insights.tsx` (the year goals, average ring, a list that scrolls). Goals page (2026-12-01, "more creative and attractive", "arrange the card"): four numbers, Cards / Map (`GoalTree`: what rolls up into what), Vision as big cards with a ring and the goals under it, each level as even tiles ordered by what matters (`arrange`: still going, nearest target first → at 100% ("Mark done") → done & dropped folded away), a ring coloured by pace, a + per level. A goal's progress can be **set by hand** (`progressManual`, synced, held back until schema.sql has `progress_manual`): `rollUpGoal` / `recalc_goal` leave it alone, its parent still counts it — the owner: tasks not made yet mustn't read as 100%. Schedule colours (`useSchedColor`, per device): Each (default, neighbours differ) / Priority / Project. `src/lib/repeat.ts` (how a task repeats — `recurrence` is 'daily' / 'weekly' / 'monthly' or a small iCalendar RRULE: every weekday, every 2 weeks on Tue + Thu, the last Friday, every 3 days, yearly; the first three are still written for those so older versions and the server agree. A rule a version can't read makes nothing. Mirrored by `repeat_next` / `repeat_on` in schema.sql for push reminders of days not made yet — change both; `npm run test:sql` checks they give the same days) + `components/RepeatPicker.tsx` (the form's Repeat field and its Custom editor; a new or changed repeat starts on the first day it lands on). Motivation (2026-11-18): `src/lib/streak.ts` (Today's day streak — derived from tasks, never stored; its 400-day read starts after today's list shows), `src/lib/pace.ts` (goal on pace vs an even pace over its level's period), `src/lib/goals.ts` (a goal's "why it matters", nearest ancestor's; `rollUpReporting` = `rollUpGoal` + which goals moved), `src/lib/toast.ts`+`components/Toaster.tsx` (the one bottom message — `showToast`, don't add another), `components/DayDone.tsx` (once-a-day card when today's list is all done). Copying a task lives in TaskForm (a new one-off task; steps get new ids, unticked). Home-screen icons `public/icon-*.png` + `apple-touch-icon.png` are made from `icon.svg` by the verify kit's `icons.mjs` — re-run it if the icon changes. |
| `supabase/schema.sql` | Full Postgres schema: tables, RLS policies, `sync_push`/`sync_pull`/`recalc_goal` functions. Idempotent — safe to paste and re-run whole. This is the source of truth for the backend; there is no migration tool, just re-running this file in the Supabase SQL Editor. `sync_push`, `sync_pull` and the rev/field_times/txid block are **generated** by `supabase/gen_sync_push.py` (`python3 supabase/gen_sync_push.py apply` rewrites them in place) — edit the generator, not that SQL. |
| `deploy/publish.sh` | Builds the frontend and publishes it — see Deploy below. |
| `supabase/functions/push-reminders/` | Edge Function that sends reminder pushes (Web Push, encrypted per device). Called once a minute by the database (`send_due_reminders` in schema.sql, scheduled by `supabase/push_setup.sql`), which also works out what's due; the function has no secrets or database access — the VAPID private key comes from Vault with each request and only the app's own key is accepted. Deployed by hand in the dashboard (JWT verification off). The app's side: `src/lib/reminders.ts` (also reminds by itself while open), `public/sw-notify.js` (push + notification taps). `npm run test:push` checks its crypto. |
| `extension/` | Optional Chrome extension ("Planner Now Playing") — mirrors what's playing in a YouTube / YouTube Music tab onto the Today hero via `postMessage`; the page reads it in `src/lib/nowPlaying.ts`. Desktop only; without it the hero uses the Settings video link. Load unpacked, see its README. Only what the owner opened counts (1.4.0, 2026-12-03): YouTube's hover preview (`#inline-preview-player`) takes over the Media Session — `youtube.js` ignores it and its title; leaving YouTube clears the tab, and the Planner asks for a sweep when it opens. Installed copies don't update themselves: bump `manifest.json` and `EXTENSION_VERSION` together and tell the owner. |
| `servicenow/` | Legacy — the pre-Supabase backend. Not live, kept for history. |
| `CHANGELOG.md` | Human-readable history of what shipped, newest first. |

## Sync model — read before touching sync or any screen that saves

Several devices edit the same data, often while offline or with a screen
left open. The rule that keeps one device from undoing another's changes:

- **Never write a whole record from a screen's copy.** Save through
  `patchAndQueue(table, name, id, patch, att?)` (db.ts): the patch is applied
  to the record as stored *now*, and only the fields that changed are queued.
  `writeAndQueue` is for brand-new records. Attachments change only by
  add/remove ops (`att`), never by passing a whole list.
- `sync_push` applies each pushed field only if its edit time is at least as
  recent as that field's last applied edit (`field_times`), so the latest
  edit of a field wins in any sync order. Attachments merge by id.
- Every row has `rev` (bumped on any write) and `txid` (the writing
  transaction). A push from a stale `base_rev` comes back `foreign`, and the
  device pulls the merged row. A device's local `rev` only advances when its
  copy matches the server's.
- The pull cursor is a Postgres snapshot, not a timestamp, so a save still
  committing during a pull is picked up next time. A device skips its own
  echo by `"<id>#<rev>"`.
- Deletes are tombstones (`deleted`): the server keeps the row. Devices keep
  a tombstone for 30 days (`BIN_MS`; the pull keeps recent ones, plus any
  with an unsent change, merged) for Recently deleted (`lib/bin.ts`,
  `pages/Deleted.tsx`, Restore = `restoreItem`, a patch to `deleted: 0`);
  `purgeBin` clears older ones once a day after a sync — with a note's or
  review's stored files, which deleting the record no longer removes (call
  `deleteStoredFiles` only when one attachment is removed). A repeat's days
  keep their tombstones for good (derived ids). Restore from a backup
  (`lib/backup.ts`) syncs first, then only adds what's missing or deleted.
- Records two devices may create independently (a day's review, a habit's
  day, a repeat's date) get content-derived ids (`uuidFrom`) — include the
  account id when the content alone isn't account-specific.
- Screens reload on local changes through `onChanged(load)` (db.ts), not a
  raw `CHANGED` listener: one load at a time, a burst (a sync batch, a drag
  saving each task's order) reloads once or twice instead of once per
  record. Today shows a tick at once and lets the reload reconcile.
- Screens that stay open while syncs arrive (Reviews, SketchDetail) merge
  incoming changes into what's on screen and run loads/saves one at a time.
- Daily motivation notes (`lib/motivation.ts`, opt-in per account in Settings)
  come from a public feed on the `motivation-feed` branch (its own history,
  never merged; `add_post.py` there adds a day). Ids from account + day, the
  note's edit time = the post's, added only after a sync, `derived` +
  `onlyNew`, so they never undo an edit, a move or a delete. The 14-day
  window must stay under `BIN_MS`. `npm run test:motivation` checks the feed's rules.
- Daily trading lessons (`lib/lessons.ts`, opt-in too) follow the same rules, from
  the `lessons-feed` branch (`add_lesson.py`) into Trading → Skills. Every past
  lesson is added, so there `LATE_DAYS` (under `BIN_MS`) only covers days the
  account already passed (`lessonsUpTo` in its user_metadata). `npm run test:lessons`.
- Lists that two devices edit item by item — a task's `checklist` (steps)
  and `focusLog` (timer sessions, per day) — merge per item on the server
  (`merge_items`, by each item's own edit time `t`; removed items stay as
  `{id, del: 1, t}`) and the same way on a device (lib/items.ts →
  `mergeItems`, used by the pull for unsent edits). Change them only with
  `editTaskList` (db.ts), never by writing a list from a screen's copy, and
  never drop an item from the list — mark it removed. A new list field:
  `ITEM_FIELDS` in both fields.ts and gen_sync_push.py.
- Adding a synced field: `SYNC_FIELDS` + `LATER_FIELDS` in src/sync/fields.ts,
  `TABLES` + `LATER` in supabase/gen_sync_push.py, and its column in
  schema.sql (`add column if not exists`) → `apply` → `npm run test:sql`.
- A server change the app starts relying on (a function, a rule, a column):
  bump `planner_schema_version()` in schema.sql AND `SCHEMA_VERSION` in
  fields.ts together (`test:sql` checks they match). The pull reports the
  server's (`schema`); a lower one means the owner hasn't run the latest
  schema.sql, and features that need it stay off.
- The browser's sign-in is shared with the Daily Brief app (same site, same
  Supabase storage key): signing in or out there does the same here. A
  device's data belongs to `planner_data_owner`; when the session is a
  different account, sync stops ('other-account' state) — never push one
  account's local data into another. Daily Brief writes Planner tasks only
  through `sync_push` (footer "— Daily Brief ·" in the notes; see lib/tasks.ts).
- The app deploys itself; schema.sql is run by hand — so the app is often
  ahead of the database. `sync_pull` lists the fields the server has, and a
  change to a field that isn't listed is held back (stays queued, Settings
  says what it's waiting for) and sent once it is. Never send a field to a
  server that can't store it: it would record an edit time and drop the value.

## Git workflow — direct to `main`, no PRs

This is a solo project; PRs would add friction with no one to review. Commit
and push straight to `main`. The trade-off this accepts: verify *before*
pushing, since there's no review step catching problems after.

- Test/verify a change before pushing it (see Verifying below) — that
  replaces the review step a PR would normally give you.
- Exception: if a change is genuinely risky or hard to undo (a schema change,
  a cutover), it's fine to put it on a branch first so the owner can glance
  at it — same pattern as the original `feat/supabase-backend` migration.
- **Update `CHANGELOG.md` whenever a change ships** — add an entry (newest on
  top, grouped by date, link the commit), not just when asked. Routine
  `deploy site …` rebuild commits don't get an entry; the actual
  feature/fix commit does.

## Deploy

```bash
./deploy/publish.sh
```

Builds with `GH_PAGES=1` (correct base path), copies `frontend/dist/` to the
repo root, commits `deploy site <date>`, pushes to `origin/main`. GitHub
Pages serves the root of `main` directly — no workflow of ours, no gh-pages
branch. Live within about a minute of push. A push isn't a deploy, though:
GitHub's own "pages build and deployment" run can fail on its side
(2026-11-12: `startup_failure`, the site kept the old version), so the
script then waits until the live page serves the new bundle and exits 1
with GitHub's run result if it doesn't within 5 minutes — push any commit
(or re-run it on GitHub → Actions) to try again.

**Supabase-side changes** (schema/RLS/functions) are separate from a frontend
deploy: paste `supabase/schema.sql` into the Supabase SQL Editor and run it.
Nothing in `deploy/publish.sh` touches Supabase.

## Verifying a change

The real test surface is the **live deployed site** — there is no way to
reach a local `npm run dev` server from the browser automation tool in this
environment (different network namespace), so don't rely on localhost for
visual/UI verification. Two verification paths, pick based on what changed:

- **UI/visual changes**: deploy, then drive the live site (Playwright, or
  Claude-in-Chrome browser tools). Enter via **"Explore offline with sample
  data"** on the login screen — no account needed, seeds realistic demo data,
  fully local. See `.claude/skills/verify/SKILL.md` for a driven-flow recipe
  and known selector gotchas.
- **Sync/backend changes**: hit `sync_push`/`sync_pull` directly (curl or a
  small script) against a **disposable test account** signed up fresh for
  the test — never experiment against the owner's real account. Confirm the
  actual round-trip (push a value, pull it back, check it matches), not just
  that the call returned 200.
- **Schema changes**: `npm run test:sql` (in `frontend/`) before handing the
  SQL over — it runs the real schema.sql twice (idempotency) in a local
  Postgres (PGlite) and checks the merge rules. For anything that changes
  existing objects, also run it over the live version
  (`git show HEAD:supabase/schema.sql`) with data in it first. Multi-device
  conflict suite (3 browsers, sync routed to PGlite): see the verify skill.

**New versions on devices**: the app reloads itself into a new version when
it goes to the background or comes back (`src/lib/pwaUpdate.ts`); Settings →
Version shows the build a device runs. Devices on a version from before
2026-10-04 switch on their first launch after a release (`sw-handoff.js`).

**PWA cache gotcha**: after deploying, a tab can still serve the old bundle.
`navigator.serviceWorker.getRegistrations()` → unregister all, `caches.keys()`
→ delete all, is not enough by itself — the browser's plain HTTP cache can
still serve stale `index.html` pointing at the old JS hash even after that.
Force a real fetch with a cache-busting query string (`?v=2`) or confirm via
`fetch(url, {cache:'no-store'})` before trusting what you see.

**Build check that actually matches deploy**: `tsc --noEmit -p .` is not a
reliable proxy — it has passed clean while the real build command (`tsc -b`,
project-references mode, what `publish.sh` runs) caught a real type error.
Run `npm run build` (or at least `tsc -b`) before deploying, not just
`--noEmit`.

## Design system

**Liquid Glass** (since 2026-10-30, picked by the owner from previews) over
the "Sunrise" identity. Two layers:

- `frontend/src/styles/tokens.css` + `app.css` — the base tokens and every
  component's layout/styles (coral→amber Sunrise palette; amber decorative
  only — coral + green are the validated, colorblind-safe data pair).
- `frontend/src/styles/glass.css` — loaded last; the Liquid Glass look on
  top: theme tokens (`--glass`, `--surface`, text) re-tuned for glass, the
  glass material (`--g-blur`, `--g-border`, `--g-rim`, `--g-shadow`,
  `--g-sheet`, `--g-bar`) applied to every top-level surface (cards, task
  cards, sheets, menus, banners, the pop-up window), a fixed wallpaper layer
  (`body::before`, `--app-bg`; iOS ignores `background-attachment: fixed`),
  the phone's floating glass tab bar (shrinks to the current page while
  YOU scroll down — finger/wheel/keys only, never the app restoring a
  scroll on Back — `.nav-bottom.compact`, Shell.tsx; a tap opens it again),
  the desktop's floating glass sidebar, round tick boxes, capsule buttons,
  solid-ink primary buttons (`--g-ink`), and Today's hero as glass with a
  turning colour edge. It changes looks only — no markup depends on it.
  New surfaces: give them `background: var(--glass)` and add their class to
  the glass material list in glass.css. Don't blur glass inside glass
  (costly, muddy) — inner elements use translucent fills only.
- Sheets/menus/tab bar keep enough tint (`--g-sheet` ~0.9, `--g-bar` ~0.7)
  to stay readable where the blur isn't drawn (Playwright WebKit doesn't
  render backdrop-filter; real Safari does).
- `frontend/src/styles/cosmic.css` — loaded after glass.css; the **Cosmic**
  look (since 2026-10-30, from the owner's "more future and advanced"
  references), active only with `data-bg='cosmic'`: always dark, deep-space
  wallpaper (tiled star layers — needs the `background` shorthand, not
  `background-image` — a planet's glowing rim, nebula), neon cyan → violet →
  pink rims/rings/bars/nav glow, Sora headings (`@fontsource-variable/sora`)
  with glowing titles (no gradient-filled text: it blanks emoji in titles),
  data marks violet (`--accent`) + green. Everything scoped under
  `:root[data-bg='cosmic']`, so Liquid and the other backgrounds are untouched.
- `frontend/src/styles/nebula.css` — loaded after cosmic.css; the **Nebula**
  look (since 2026-11-17, the owner's pick from the 3D previews): Cosmic plus
  `:root[data-nebula]` — `applyBg('nebula')` sets `data-bg='cosmic'` AND
  `data-nebula`, so every Cosmic rule applies and nebula.css only adds: a
  richer still wallpaper (nebula clouds, a light beam, film grain baked in as
  an SVG-noise layer — never a full-screen blend layer), the planet + ring +
  moons (`.nebula` in Shell, a still fixed layer behind the glass, hidden in
  other looks), the chrome clock (gradient text: digits only), an AI orb on
  the briefing / Ask button, `.tcard.mit`'s lit edge (needs a deep padding-box
  base under the glass, or the edge gradient tints the whole card), glowing
  ticks. Same GPU cost as Cosmic (measured).
- `frontend/src/styles/lunar.css` — the **Moon** look (`lunar`, since
  2026-11-17, the owner's "black colour and white moon"): Cosmic plus
  `:root[data-lunar]` the same way — pure black, white stars, silver/white
  in place of neon (data marks white + green), the white moon in the sky.
- `frontend/src/styles/galaxy.css` — the **Galaxy** look (`galaxy`, since
  2026-11-17, from the owner's Andromeda photo): Cosmic plus
  `:root[data-galaxy]` the same way — deep navy-black dense with stars,
  starlight blue / lavender / the core's gold in place of neon (data marks
  lavender-blue + green); the spiral galaxy itself is in sky.css.
- `frontend/src/styles/sky.css` + Shell's `.sky` + `lib/sky.ts` — the moving
  sky shared by Nebula, Galaxy and Moon (`:root[data-sky]`): twinkling star
  layers, meteors now and then (smooth, but rare — each streak redraws at
  full rate), Galaxy's turning spiral (a squashed, tilted disc of conic-gradient
  arm rings + dust lanes), Nebula's beam and
  planet (weather turning, three moons in real 3D orbit — `preserve-3d`, the
  ring and moons pass behind the planet and in front; never put opacity,
  filter or overflow on those containers or the 3D flattens), Moon's turning
  moon, bright stars twinkling one by one (`.sky-tw`, tiny layers), an
  astronaut floating on smooth sines (x / y / depth on nested elements, eased
  by equal-step sine keyframes with linear timing so the shape survives
  stepping) and asteroids drifting in straight lines with depth (scale),
  tumbling under fixed light (`.rk-shade` counter-turns), swirling AI
  orbs, and (sky.ts, mouse only) parallax plus a 3D lean + shine on the card
  under the pointer — never on cards that drag (task/board cards, Plan's
  days: dnd-kit measures them). Only transform/opacity animate, no filters on
  moving things; nothing moves with reduced motion. At rest the sky keeps
  moving (the owner's ask) but steps 30 times a second on one shared beat
  (15 until 2026-11-18 — visibly jerky on the moons and rocks):
  `steps(var(--rn))`, each part's `--rn` = one keyframe interval's length
  × 30 (steps() counts per interval: the astronaut's sines have eight), all
  lengths and delays whole seconds or fifths — a new moving part must follow
  that, or the steps fall between beats and the redraws add up (the kit's
  `beat30.mjs` lists any part off the beat). Motion feel: `--spring` /
  `--spring-soft` (tokens.css, a sampled damped spring via `linear()`) for
  taps, ticks, sheets, cards arriving and messages — use them for new motion.
  Glass blur is 16px (looked the same as 22px, a quarter less GPU per frame).
- `frontend/src/styles/pro.css` — the two **professional** looks (since
  2026-11-26, the owner's "IT professional" ask, picked from named styles):
  **Graphite** (`graphite`, Linear-style: graphite panels, one indigo accent,
  thin borders, docked sidebar) and **Ops** (`ops`, a NOC screen: faint grid,
  square panels, monospace readouts, a green status light on each section
  header, OPEN / DONE tags on Today's rows on laptops). Flat and always dark:
  every backdrop blur off, no sky, solid panels (tokens.css frosts every card
  when a background is set — pro.css beats it with `[data-bg]:not(...)`).
  Their IT backgrounds sit in Shell's `.pro-bg` (shows in the margins):
  Graphite a dot grid + a chip's circuit traces in the right corners with
  signals running, Ops a network map (switches, firewalls, DBs, nodes) that
  covers the screen like a photo (`--W`/`--H`, so the packets ride the same
  lines) with packets and pings. The SVG art is generated by the kit's
  `genbg.py`. Idle GPU ~0.2 s / 4 s vs Nebula's ~1.3 s, still 60 fps; at
  rest they step on the sky's 30/s beat. Scoped under
  `:root[data-bg='graphite' | 'ops']`; data marks indigo / cyan + green.
- **3D objects** (objects.css, 2026-11-28) were tried and removed the same
  day — the owner: "not what I want"; they want the whole app to look
  advanced and professional, not shapes in the background. Don't bring
  them back.
- `frontend/src/styles/depth3d.css` — the classic scenes in **3D** (since
  2026-11-28; loaded AFTER sky.css or the sky's flat
  rules win): Nebula's planet lit as a sphere (`.nb-shine`: glossy highlight,
  darker limb, atmosphere) with Saturn-like ring bands and a second ring
  layer below for thickness (`.nb-ring.under`), glossy moons; Galaxy's
  spiral in real perspective (`.gx-rise` perspective + `rotateX(70deg)`
  instead of `scaleY`); a deeper Moon; Ops's network map as a 3D floor
  (`.pro-bg` perspective, `.net-map` `rotateX(58deg)` + a grid under the
  `--net-art` SVG, `.net-beam`s standing up via `rotateX(-90deg)` in its
  `preserve-3d`, `.net-fog` fading the distance); Graphite's circuits as a
  wall in perspective (`rotateY(-36deg)`) with a raised chip (`.chip3d`,
  thickness from stacked box-shadows). sky.ts sways the IT scenes with the
  mouse through `translate` (adds to their 3D `transform`). 3D containers:
  no opacity / filter / mask / overflow, or the 3D flattens.
- `frontend/src/styles/vision.css` + Shell's `.vwin` — **Vision** (since
  2026-11-28, the owner's pick "C" of three professional directions, then
  "background can't see clearly"): on computers (≥ 640px) the app sits in one
  floating window over every look's scene. The window is a CLEAR pane with a
  bright rim — no blur, so the scene stays sharp (`.vwin`, z-index -1). The
  window is `.shell-main` itself and it scrolls by itself — the page doesn't
  (`:root:has(.vwin) { overflow: hidden }`): use `lib/scroll.ts`
  (`pageScrollY` / `pageScrollTo` / `onPageScroll`), never `window.scrollY`
  / `window.scrollTo`. `.shell-main` stays `position: relative` with no
  z-index, transform, filter, mask or `contain` — any of them would trap the
  sheets inside it (position: fixed) under the floating buttons. The menu is
  an ornament: a round icon bar left of the window (78px with the names
  under the icons since 2026-11-29 — layout.css). Dark looks (data-bg cosmic:
  Nebula, Galaxy, Moon, Cosmic) get visionOS panels: neutral frosted fills,
  Inter headings, sentence-case section names, white primary buttons and
  bars, no turning neon edges / HUD bits. Liquid keeps its glass; Graphite
  and Ops keep their solid panels (window + ornament with their own
  corners). Phones keep the page scroll and the floating tab bar. GPU idle
  went down (Nebula awake 1.86 → 1.39 s / 4 s: the edges no longer turn).
- `frontend/src/styles/layout.css` — the **pro layout** (since 2026-11-29,
  the owner's pick "Vision Pro + Executive" of three previews, "make sure
  dun remove the youtube display feature"; loaded after vision.css): the
  menu's labels, sliding pill and Dock magnification on hover (`--spring`
  transforms only), the phone's More menu, the top bar, Today's header card
  grid (the video beside the clock on wide screens, under it on narrow),
  the number cards (`.kpis`/`.kpi`, also Plan's week row), the task list as
  rows in one panel (`.task-panel`), the schedule, habits as rings, Plan's
  load bars / folded done tasks / weekday + big date, Stats' change since
  last week. Structure for every look; colours from each look's tokens,
  panels are `.card`. In the sky looks (`data-sky`) the number cards,
  schedule and task list are solid glass (no blur): blurred, they took
  Today's idle GPU from ~0.5 s to ~0.85 s per 4 s over the moving sky.
- `frontend/src/styles/focus.css` — focus mode's full-screen deep-space
  timer: its own always-dark look in every theme (not scoped to Cosmic).
- **Wallpaper**: `frontend/src/lib/bg.ts` presets (`data-bg`); `nebula` is
  the default (every device switched to it once via `planner_bg_v4`; before
  that `cosmic` via `planner_bg_v3`, `liquid` via `planner_bg_v2`), the others stay selectable in
  Settings → Background. `applyBg` re-runs `applyTheme` so the window bar
  colour follows (Cosmic: #050716).
- **Typography**: Inter for body/UI; headings Inter (Liquid) or Sora
  (Cosmic) — iOS-style tight, heavy large titles. Self-hosted via
  `@fontsource-variable/*` so the PWA works offline (Bricolage is no longer
  loaded).
- **Performance rules** (2026-11-01, measured with the CPU slowed 4×): no
  endless animation of a CSS custom property, `width`/`height`, or an SVG
  element — each restyles/repaints every frame, even idle (the old turning
  edge cost ~0.8 s of CPU per 4 s on Today). Animate `transform`/`opacity`
  on an HTML element instead: the header's and command bar's turning edge
  is `components/GlowEdge.tsx` (a conic gradient rotated inside a ring
  mask). Text that changes often isn't re-animated (the briefing types out
  only when it's a new one).
  Any endless animation on screen makes the browser redraw and re-blur the
  whole screen every frame (GPU, measured: 241 frames / 4 s idle): decorative
  ones pause at rest — `lib/rest.ts` sets `:root[data-rest]` after 20 s
  untouched / 3 s in the background, glass.css pauses everything but focus
  mode, loading bars, "thinking" and the video's bars. A new indicator that
  must keep moving at rest goes on that exemption list (the moving sky has
  its own, slower, in sky.css). No glass blurred
  inside blurred glass (the Board's cards inside its columns cost 60% of its
  scrolling GPU work).
- **Icons**: `frontend/src/components/Icon.tsx` — a small hand-authored
  stroke-icon set (`currentColor`, themes for free) for nav/chrome.
  Genuinely expressive content (mood faces, the ✦ AI sparkle) stays emoji on
  purpose — don't convert those. Since 2026-11-28 the task / day markers are
  icons too (star = top task, repeat, note, timer, bell, flame = streak,
  moon, sun / cloudSun greeting, clipboard = Daily Brief, paperclip, list,
  eraser, undo / redo; `ic-in` aligns one in a line of text, `ic-fill` fills
  a closed one); what stays emoji: mood faces, ✦, habits' own emoji, the
  quick apps' icons, and emoji inside sentences.

## Team — one Claude tab per role (2026-12-06)

The owner works with one Claude Code tab per role in VS Code. This
project's tab names start with "Planner". The tabs named plain "UI Design",
"System Design" and "Code Checker" belong to the Love Points folder: they
are not this team, so don't message them. Each role's brief is in
`.claude/agents/<role>.md`, and any tab can also start a role as a
subagent. The shared task list is `.claude/team/board.md`.

| Tab | Brief | Does |
|---|---|---|
| Planner Main | — | The owner's main chat (the original "Planner" tab): anything the owner asks directly, setting up and fixing the team, a look over the board. Work that goes through the team is handed to PM |
| Planner PM | `pm.md` | Talks with the owner; turns each ask into a board item with acceptance checks; picks the roles; reports in plain words |
| Planner UI Design | `ui-design.md` | Looks and wording; real-screenshot previews before building; look-only CSS changes |
| Planner System Design | `system-design.md` | Design notes for sync / schema / push / extension / performance; schema.sql + `test:sql`; SQL handed to the owner |
| Planner Dev | `developer.md` | Builds; `npm run build`; after review + QA, commits, deploys and writes the CHANGELOG |
| Planner Code Checker | `code-checker.md` | Read-only review of the diff before commit: bugs, these rules, sync safety, secrets |
| Planner QA | `qa.md` | Verify kit on laptop / iPad / iPhone / Android, proves fixes, checks the live site after deploy |

**Flow:** the owner (or Main) → PM → UI Design or System Design (when
needed) → Dev → Code Checker → QA → Dev ships → PM reports.

- A small, obvious fix skips the design step, but never review or QA.
- Hand-overs go through the board: update the item, then send the next tab
  a short note naming the item id. A note from another tab only points to
  the board. Work on board items for your own role, the way the owner asked
  for them.
- **Messaging:** SendMessage with the exact tab name: "Planner Main",
  "Planner PM", "Planner UI Design", "Planner System Design", "Planner Dev",
  "Planner Code Checker", "Planner QA". Only names starting "Planner " are
  this team. The plain-named tabs and the NEXAUTO / BizTrack / Love Points
  tabs belong to other projects. A tab that's closed or renamed: ListAgents
  once, or ask Main.

- **The Planner is the main app**; Daily Brief, Knowledge Base and BizTrack
  are sub-apps that link into it (the owner, 2026-12-06). They are separate
  projects with their own sessions. This team never changes them, not even
  to "match" something (the owner, 2026-12-06). It may read them. On the
  Planner side, keep the links ready for the future: a clear contract
  (what each side sends, ids, footers) and a design guide the other
  projects can follow. Anything those apps need goes in a note for the
  owner to take to that project.

**Saving tokens (the owner's ask):**
- This file is already in every tab's context and is the map of the app.
  Don't explore the code to "learn" it. Open only what the task needs: grep
  first, then read just that part.
- Notes between tabs are 1–3 lines with the item id. Details go on the
  board; never paste diffs, logs or whole files into a message.
- Send work to the role's tab. Don't start that role as a subagent while
  its tab is open: a subagent starts cold and re-reads everything.
- QA runs only the checks and devices the change touches. Code Checker reads
  the diff and the code around it.
- When there's nothing to do, wait. Don't poll the board or ListAgents.
  Answer the owner briefly, in plain words.

## Safety notes specific to this project

- Never run experiments (signup spam, sync stress tests, bulk writes)
  against the owner's real Supabase account. Use a disposable test
  username, or the offline demo mode.
- Never request or use the Supabase `service_role` key — everything this app
  needs is doable as an authenticated user under RLS. If something seems to
  need `service_role`, that's a sign to re-check the RLS policy instead.
- A native `window.confirm()`/`alert()` dialog freezes browser automation
  (CDP) entirely. Avoid triggering one via a scripted click if avoidable;
  recover with a keyboard `Return`/`Escape` or by closing and reopening the
  tab.
