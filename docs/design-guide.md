# Planner design guide

The look of the Planner, and the rules any new screen follows. The owner picked direction B, "one window, own sky per app", on 2026-12-06 (P-002). The readability rules were built in P-009.
The Planner is the main app; Daily Brief, Knowledge Base and BizTrack link into it. **This team never changes those apps.** §10 is written so their own teams can match the Planner if the owner asks them to.

Where it lives in this repo: tokens in `frontend/src/styles/tokens.css`, each look's file (`nebula.css`, `lunar.css`, `galaxy.css`, `cosmic.css`, `pro.css`), the window in `vision.css`, the layout in `layout.css`, and the readability and touch rules in `readable.css` (loaded after `layout.css` and `ai.css`). CLAUDE.md → Design system is the map of those files. This guide covers the rules.

## 1. The idea
**A clear window over your own sky.**
- Dark by default. The Planner's default look is **Nebula**; Moon, Galaxy, Cosmic, Graphite, Ops and the light Liquid stay selectable in Settings → Background. Each one follows these rules through its own tokens.
- A **sky** fills the screen behind everything. In the Planner it moves slowly and stops at rest.
- On laptops (≥ 640px) the app sits in one **window**: a clear pane with a bright 1px rim and **no blur**, so the sky stays sharp. On phones the page scrolls over the sky, with a floating tab bar at the bottom.
- Inside the window are **panels**: firm, dark and slightly see-through, with white text. The sky shows in the gaps between panels, never behind text.
- **One accent**, plus **green for done**. Nothing else gets colour unless it carries meaning (§3).
- One font, **Inter**: large heavy titles, calm body text, **nothing under 12px**.

## 2. Sky and accent per app

| App | Sky | `--bg` | `--accent` | `--accent-bright` | `--ok` |
|---|---|---|---|---|---|
| **Planner** | Nebula: pink and blue nebula, planet with ring and moons | #060818 | #8B7CFF | #A99BFF | #34D399 |
| Daily Brief (proposal) | Cosmic: deep space, neon violet-to-pink rim | #060818 | #8B7CFF | #A99BFF | #34D399 |
| Knowledge Base (proposal) | Moon: pure black, white stars, white moon | #000000 | #E8E9EE | #FFFFFF | #4ADE80 |
| BizTrack (proposal) | Galaxy: navy-black, spiral galaxy | #03040B | #9AA8FF | #B8C2FF | #4ADE80 |

The other rows are only a proposal. They become real only if the owner takes them to those projects. To use one, export one still frame of the sky as a WebP image and set it as a fixed full-screen background.

## 3. Colour

### Tokens
The Planner's values, shown in the sky looks (`:root[data-bg='cosmic']`). Every other look sets the same names.
```css
:root {
  color-scheme: dark;
  --bg: #060818;  --accent: #8B7CFF;  --accent-bright: #A99BFF;  --ok: #34D399;
  /* text: always derived from --text-1, so each look keeps its own tint (Moon neutral, Galaxy blue) */
  --text-1: #EEF1FF;                                                     /* titles, body */
  --text-2: color-mix(in srgb, var(--text-1) 84%, var(--surface));       /* secondary, labels */
  --text-3: color-mix(in srgb, var(--text-1) 72%, var(--surface));       /* hints, meta, a third chart series */
  /* Graphite and Ops: 80% / 68% (their panels are solid) */
  /* status: each one always comes with a word or an icon, never colour alone */
  --danger: #FF6B8B;   /* late, overdue, delete */
  --warn:   #FFC46B;   /* behind pace, needs attention */
  /* surfaces */
  --v-card:    rgba(24, 26, 48, 0.78);   /* any panel that holds text (Moon .80 neutral, Galaxy .78 blue) */
  --v-card-hi: rgba(36, 38, 66, 0.86);   /* the selected or top item */
  /* number cards, schedule and task list over the moving sky: solid, no blur */
  /* linear-gradient(160deg, rgba(36, 38, 66, .86), rgba(18, 20, 38, .88)) */
  --fill: rgba(255, 255, 255, 0.045);    /* wells inside a panel */
  --line: rgba(255, 255, 255, 0.12);     /* borders, dividers */
  --rim:  rgba(255, 255, 255, 0.16);     /* the window and floating bars */
}
```

### One job per colour
| Colour | Means | Never |
|---|---|---|
| Accent | the app, what's selected, the main data series, links, "Next up", AI suggestions (✦) | a status |
| Green `--ok` | done, on pace, "Done" counts | decoration |
| Red `--danger` | late, overdue, delete | anything that isn't late or destructive |
| Amber `--warn` | behind pace, needs attention, always next to words ("Behind by 31%") | a number card's colour, a brand colour |
| Grey `--text-3` | information that isn't a status (e.g. Plan's "Busiest day") | — |

Number cards take their colour from `--kc`: Today = accent, Next up = accent, Streak = amber (the flame), Week = green; Goals → Done = green; Plan → Busiest day = grey. Charts use the accent plus green; a third series is `--text-3`. Coral and amber gradients belong to the old Sunrise light look only.

### Contrast
- Body, secondary text and labels: **at least 4.5:1**. Big numbers and titles (≥ 24px, or ≥ 18.7px bold): at least 3:1.
- Measure over the **brightest part of the sky** behind the text (the planet, the galaxy's core), not the dark parts.
- Text that sits straight on the sky (page subtitles, section names, a level's count and average) gets a soft dark halo (`text-shadow`). The sky itself stays sharp. Segmented controls on the sky get a firm backing (`rgba(14, 16, 36, .8)`), and so does Today's "Plan tomorrow" (a halo reached only 1.1–3.8:1 where the planet's ring or the galaxy's core passes behind it).
- On phones, page subtitles wrap at 66% of the width, before they reach the planet.

## 4. Type
Font: `"Inter Variable", Inter, -apple-system, system-ui, sans-serif`, self-hosted so the app works offline. Numbers use `font-variant-numeric: tabular-nums`. Cosmic's headings use Sora.

| Role | Laptop | Phone | Weight | Tracking | Colour |
|---|---|---|---|---|---|
| Page title | 36.8px / 1.08 | 30.4px | 800 | −0.045em | #FFF |
| Big number (number cards, clock) | 36.8px / 1.0 | 31.2px | 750 | −0.045em | --text-1 |
| Section title | 16.8px / 1.5 | 16.8px | 650 | −0.015em | #FFF |
| Body | 16px / 1.5 | 16px | 400 | −0.006em | --text-1 |
| Page subtitle, meta | 14.4px / 1.5 | 14.4px | 400 | 0 | --text-2 |
| Label (the smallest text allowed) | **12px** / 1.3 | 12px | 600 | +0.01em, sentence case | --text-2 |

- **No text under 12px**: labels, tags, times, schedule blocks, hour labels, keyboard hints and form labels included. A number's small unit (`<small>`) is at least 12px or 0.42em, whichever is larger.
- Labels are in **sentence case**: no spaced capitals. They may wrap to two lines but are never cut off with "…".
- Titles are plain white. No gradient-filled text, which blanks emoji (Nebula's clock digits are the one exception).

## 5. Spacing, corners, depth
- **Spacing** in 4px steps: 4, 8, 12, 16, 20, 24, 32, 48px. Panel padding 16×18px (14×15px on phones); header card 20×22px. Gap between panels 16px (12px on phones).
- **Corners:** window 32px · panel 24px · row, input and list item 18px · small well 12px · buttons, tags and the tab bar fully round (999px).
- **Depth:** panel `inset 0 1px 0 rgba(255,255,255,.09), 0 18px 40px -24px rgba(0,0,0,.7)`; window `inset 0 1px 0 rgba(255,255,255,.28), 0 40px 90px -36px rgba(0,0,0,.75)`.
- **Blur:** one layer at most, on floating bars and sheets only (`blur(16px) saturate(1.75)`). Never blur glass inside blurred glass. Panels over the moving sky get no blur.

## 6. Components
- **Window** (laptop): `border: 1px solid var(--rim); border-radius: 32px`, a faint white-to-clear gradient, **no backdrop-filter**. The window scrolls; the page doesn't (use `lib/scroll.ts`).
- **Panel / card:** `var(--v-card)`, a `--line` border, 24px corners, the depth shadow. A number card has a 12px label, a big number, then one line of `--text-2`.
- **Buttons:** primary is solid white (`rgba(255,255,255,.94)`) with dark ink (#12131F), weight 600, 13–14px, fully round. Secondary is `--fill` with a `--line` border. Danger is a `--danger` outline. They look 32–36px tall; on touch screens they're **44px to tap** (§6a).
- **Input:** `--fill`, a `--line` border, 18px corners, 44px tall, 16px text (stops iOS zooming in), placeholder in `--text-3`, a 2px accent ring on focus.
- **Sheet:** `rgba(12,14,42,.92)` with the one allowed blur, 24px top corners, a grab handle on phones; Escape closes only the top layer (`useEscape`); on touch screens it sits above the keyboard.
- **Navigation:** on laptops, a round icon bar (78px) left of the window, names under the icons, a pill that slides to the current page. On phones, a floating round tab bar: 5 tabs plus More, 54px items, names at 12px.
- **Tag / chip:** fully round, `--fill`, 12px weight 600; selected = accent text on `color-mix(in srgb, var(--accent) 18%, transparent)`.
- **Progress:** rings and bars in the accent; done in green; behind pace in `--warn`, with words.
- **AI suggestions:** one look for every ✦ proposal (`ai.css`): the Ask answer card, the compact strip, the dashed ghost where a suggestion would land, the checklist sheet, the suggestion chip. Every applied suggestion can be undone.

### 6a. Touch screens: 44px to tap, the look unchanged
Everything you can tap is at least 44×44px on a touch screen (`@media (pointer: coarse)`). The laptop look doesn't change. Ways to get there, in order of preference:
1. **An invisible tap area:** the control gets `position: relative`, and its `::after` is `width/height: max(100%, 44px)`, centred. Use `::before` if `::after` is already taken. The tick's `::before` is its done ring, so its tap area is `::after`.
2. **A box that clips its children** (`overflow: hidden`, or a row that scrolls sideways): add padding with an equal negative margin to the box or the row, so the area grows but nothing moves.
3. **Fields and rows** that are a few pixels short: `min-height: 44px`.
4. **Neighbours that are closer than 44px** (Plan's drag handle beside the tick, stacked rows): the row grows to 44px on touch, and the tick, the main action, sits on top (`z-index`). The handle's area grows away from it.
5. **Dots** (the habit card's page dots): each button is a square cell that shares the row (up to 44px wide, 44px tall), so many habits never overflow. The button paints nothing itself (`background-clip: text`, and it has no text); the dot is its `::before`, in the middle. The row is placed (`position: relative`), so the cells lie on top of the carousel above, and it has 9px under the dots, so each cell ends inside the card. With a keyboard, the focus ring goes round the dot, not the cell.
Exempt: schedule blocks, whose height is their time; the faint outer habit cards, which are pictures and bring their card over when tapped.

## 7. Icons
`components/Icon.tsx`: hand-drawn strokes on a 24×24 grid, stroke 1.8, round caps and joins, `currentColor`; 20px by default, 16px in a line of text, 24px in navigation. Emoji are only for expressive content: mood faces, ✦ for AI, habits' own emoji, the quick apps' icons. No emoji in titles, buttons or navigation.

## 8. Motion
Only `transform` and `opacity` animate. Taps, sheets and arriving cards use the spring (`--spring`, `--spring-soft`). Decorative motion stops after 20 seconds untouched (`lib/rest.ts`); the sky keeps its own slow 30-per-second beat. Nothing moves with reduced motion. No endless animation of sizes, custom properties or SVG elements.

## 9. Checks for any change that touches the look
- Contrast as in §3, over the brightest sky, in Nebula; spot-check the other looks.
- Nothing under 12px; no cut-off labels.
- Every control 44px to tap on touch screens; the laptop look unchanged.
- No sideways scroll at 360px wide.
- Laptop, iPad, iPhone and Android widths.
- One accent plus green; status colours always next to words.
- Idle GPU no worse (the verify kit).

## 10. If another app wants to match (for that app's own team)
1. Paste the §3 tokens and set the four values from its row in §2.
2. Go dark only (`color-scheme: dark`; remove light and system switching).
3. Add the sky image as a fixed background.
4. Switch the font to Inter, self-hosted.
5. Restyle cards, buttons, inputs, sheets, tags and navigation to §6.
6. Raise all small text to 12px and every tap area to 44px (§6a).
7. Run the checks in §9.

To link into the Planner, a sub-app keeps the Planner's contract (what each side sends, ids, footers such as Daily Brief's "— Daily Brief ·"). That contract is the Planner's to define, not this guide's.
