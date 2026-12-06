# Linking an app to the Planner: the contract (version 1, 2026-12)

The Planner is the main app. Daily Brief, Knowledge Base and BizTrack are
sub-apps that link into it. This page is what a sub-app may do, and what the
Planner promises in return. The Planner side is built and tested in this
repo. A sub-app's side is decided by the owner in that app's own project.

There are two ways in:

| | A. Add-to-Planner link | B. Direct write (`sync_push`) |
|---|---|---|
| What happens | The sub-app opens a Planner link. The Planner shows a filled-in new task, and the owner saves it. | The sub-app writes tasks itself with the owner's Planner sign-in. |
| Needs | Nothing: no key, no sign-in, works offline | Same Supabase project, the shared sign-in (same web address), this contract's rules |
| Sees the Planner's changes | No | Yes (reads its tasks back) |
| Used by | Knowledge Base, BizTrack (recommended) | Daily Brief (since 2026-10) |

Start with **A**. Use **B** only when the sub-app must show the task's state
(done, renamed) back to the owner.

## A. The Add-to-Planner link

```
https://yapseng98.github.io/Personal-Planning/#/?add=1&title=…&src=kb&ref=…
```
Every value is `encodeURIComponent`-encoded. Keep the whole link under 2,000
characters.

| Parameter | Required | Meaning and limits |
|---|---|---|
| `add=1` | yes | Open a new task. Without the rest it's an empty one (the home-screen shortcut). |
| `title` | yes | Plain text, up to 200 characters |
| `notes` | no | Plain text, up to 1,000 characters. The Planner adds the footer itself (below). |
| `url` | no | `https://` only. Goes into the notes as "Link: …". |
| `due` | no | `YYYY-MM-DD`, a real date |
| `time` | no | `HH:MM` (24-hour), on `due`. Needs `due`. |
| `hours` | no | 0.25–12; the length of the time block (default 1 with `time`) |
| `src` | yes with `ref` | `kb`, `biztrack` or `daily-brief`. Anything else is ignored. |
| `ref` | no | The sub-app's own id for the thing, up to 200 of `A–Z a–z 0–9 . _ : -` |

What the Planner does:
- **It never saves from a link by itself.** The owner sees the filled-in form
  and presses Save. (Any website could link here, so a link alone must change
  nothing.)
- Anything out of range is dropped, not guessed. Text is shown as text,
  never as HTML.
- With `src` + `ref`, the task's id is derived (below). If that task already
  exists, the Planner opens it instead of making a copy ("Already in your
  planner"). If it was deleted, saving brings it back.
- The task gets `source` = `src`, `sourceRef` = `ref`, and a footer as the
  last line of its notes: `— Knowledge Base · <title of the thing>` /
  `— BizTrack · <activity>`.

## B. Writing directly (Daily Brief's way)

Rules. Each one is already relied on and tested (`npm run test:sql` →
"Daily Brief's Take contract"):
1. **Only through `sync_push`**, never `insert` / `update` on the tables.
   One item per task:
   `{ table: 'task', client_uuid, payload, edited_at, base_rev, fields, field_times }`.
   The payload has **only the fields this app sets**. `fields` lists them, and
   `field_times` stamps each one `Date.now()`.
2. `base_rev`: the `rev` this app last read, or `null` for a new task (and for
   "take again"). An answer with `foreign: true` means the Planner changed
   something else meanwhile. Re-read; nothing was lost.
3. **Fields a sub-app may set:** `title`, `notes`, `state` (`open` / `done`),
   `priority` (1 = critical … 5), `due` (`YYYY-MM-DD` or `''` to clear),
   `deleted` (`true` = the Planner's soft delete: it lands in Recently deleted
   for 30 days), `source`, `sourceRef`.
   **Never:** project, goal, steps (`checklist`), focus time, repeats, order,
   top task. Those belong to the owner's planning in the Planner.
4. **Read back** with a plain `select` of named columns, filtered by `source`
   (database version 1+, see below) or the footer, and `deleted = false`. RLS
   shows only the owner's rows. The Planner's values win in the display,
   because the owner may have edited them there.
5. **Live updates:** listen to `sync_signals` (bumped on every task change
   from any device).
6. Ids, `source` and the footer as below. The footer's start must never
   change.

## The shared rules

**Task id.** A sub-app's task always gets the same id for the same thing, on
every device, so adding twice finds the existing task instead of making a copy:
`uuidFrom('<src>:<account id>:<ref>')`, which is SHA-256 of that text, the
first 16 bytes, version bits `0x50` (byte 6) and variant `0x80` (byte 8), in the
usual 8-4-4-4-12 form. (The Planner's `db.ts uuidFrom` and Daily Brief's
`taskIdFor` are the same function.) Test vector:
`daily-brief:00000000-0000-4000-8000-000000000001:item-1` →
`d8458446-8fac-50e5-94bd-373e2fb08e06`.

**`source` / `sourceRef`** (columns `source`, `source_ref`): which app made
the task (`daily-brief`, `kb`, `biztrack`; empty = made in the Planner), and
that app's id for it. They're set when the task is made and never copied: a
task copied in the Planner is the owner's own. A Planner whose database hasn't
been updated yet holds them back and sends them later. Check
`sync_pull(...).fields.task` includes `source` before relying on reading it.
Daily Brief's tasks from before version 1 were tagged by their footer.

**Footer.** The last line of the notes: `— <App name> · <detail>`. It still
marks tasks for Planner versions from before `source`. A sub-app writing
notes keeps exactly one footer, always last.

**Database version.** `sync_pull` answers `schema`: 1 since this contract.
Each bump is listed in `supabase/schema.sql` → `planner_schema_version()`.

**Privacy.** A sub-app's task carries what the owner needs to act, nothing
about other people beyond a first name:
- no phone numbers, emails, addresses, order amounts or customer notes.
  BizTrack: "Call Mei about the Tuesday meet-up", not her number;
- the Planner's AI (Groq, through the owner's own helper) never gets a
  BizTrack task's notes;
- a sub-app gets nothing from the Planner through a link (A). Option B is
  different: it signs in as the owner, so the database would let it read and
  change the **whole** Planner account. Only this contract limits it to its own
  tasks (by `source` or footer). That's why B is for the owner's own apps
  only, and why A is recommended for anything new.

## What each sub-app would need (the owner decides, in that project)
- **Daily Brief:** already on B. Next: set `source: 'daily-brief'` and
  `sourceRef` (the item key) on Take, and find its tasks by `source` instead of
  the footer (keep the footer).
- **Knowledge Base:** an "Add to Planner" link per resource (`src=kb`,
  `ref=` the resource id, `url=` the resource). Its own progress table should
  get a real sign-in before anything links to it.
- **BizTrack:** an "Add to Planner" link on an activity (`due`, `time`,
  `hours`, `src=biztrack`, `ref=` the activity's sys_id), shown to the
  owner only, not to downline users.

## Changing this contract
The Planner keeps everything above working for apps that already use it.
A change that could break a sub-app needs the owner's OK, a new version
number at the top of this page, and a note for that app's project.
`npm run test:sql` fails if the Planner's database stops accepting Daily
Brief's shape.
