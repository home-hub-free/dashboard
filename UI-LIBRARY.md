---
title: Home Hub UI Library
summary: The dashboard component catalog — every reusable class with markup snippets, plus the recipe for adding a new screen. Principles live in DESIGN.md; live gallery at /ui-kit.html.
status: LIVE
owner: dashboard
updated: 2026-09-01
tags: [dashboard, ui, components]
---

# Home Hub UI Library

## Index

- [0. Architecture — where styles live](#0-architecture--where-styles-live) — the ui/ vs views/ layering
- [1. Tokens (`ui/_tokens.scss`)](#1-tokens-uitokensscss) — the design tokens the whole kit reads
- [2. Color semantics — the four lamps ("Vesper", the house after dark)](#2-color-semantics--the-four-lamps-vesper-the-house-after-dark) — what each accent means
- [3. Elevation](#3-elevation) — the surface + shadow scale
- [4. Buttons (`ui/buttons.scss`)](#4-buttons-uibuttonsscss) — button variants and states
- [5. Forms (`ui/forms.scss`)](#5-forms-uiformsscss) — inputs, selects, toggles
- [6. Page scaffolding (`ui/layout.scss`)](#6-page-scaffolding-uilayoutscss) — app bar, page, content columns
- [7. Panels, rows, pills (`ui/panels.scss`)](#7-panels-rows-pills-uipanelsscss) — the grouping primitives
- [8. Device tiles & sensor chips (`ui/tiles.scss`)](#8-device-tiles--sensor-chips-uitilesscss) — the glance-surface tiles
- [9. Detail overlay (`ui/overlay.scss`)](#9-detail-overlay-uioverlayscss) — the per-device detail sheet
- [9b. Time track (`ui/time-track.scss`)](#9b-time-track-uitime-trackscss) — the direct-manipulation 24h range/point picker
- [9c. Progressive creation overlay](#9c-progressive-creation-overlay) — the multi-step "When → Do → Only when → Save" recipe
- [10. Toasts (`ui/toast.scss`)](#10-toasts-uitoastscss) — transient notifications
- [10b. Loading states (`ui/loading.scss`)](#10b-loading-states-uiloadingscss) — skeletons + spinners
- [11. Navigation (`ui/nav.scss`)](#11-navigation-uinavscss) — sidebar + bottom nav
- [12. Responsive & mobile rules](#12-responsive--mobile-rules) — breakpoints + phone layout
- [13. Motion](#13-motion) — the motion scale + reduced-motion
- [14. bindrjs gotchas (the ones that bite stylists)](#14-bindrjs-gotchas-the-ones-that-bite-stylists) — reactive-render traps
- [15. Recipe: adding a new screen/tab](#15-recipe-adding-a-new-screentab) — the step-by-step for a new view
- [16. Do / Don't](#16-do--dont) — the quick rules

The component catalog for the dashboard. **Read this before building any new
screen, tab, or component** — everything you need already exists as a documented
primitive. `DESIGN.md` holds the design *principles* (color semantics, elevation,
bindrjs gotchas); this file holds the *parts list* and the recipes.

**Live gallery:** `npm run dev` → <http://localhost:8081/ui-kit.html> renders every
primitive below from the real stylesheet.

---

## 0. Architecture — where styles live

```
src/styles/
  style.scss          ← entry manifest (import order documented inside)
  ui/                 ← THE LIBRARY — generic, reusable. Build screens from these.
    _tokens.scss        design tokens + breakpoint mixins
    base.scss           body, ambient bg, shared keyframes, a11y guards
    buttons.scss        neutral <button> base + .btn-* variants, .toggle-button, .switch
    forms.scss          labels, inputs, selects, sliders, .form-group
    layout.scss         app shell, .page-head, .section-title, .page-col, .empty-state
    nav.scss            bottom bar (phone) / top app bar (desktop)
    panels.scss         .panel, .panel-row, .pill, .icon-bubble, .state-dot
    tiles.scss          device tile + channel controls + sensor chip
    overlay.scss        detail-overlay sheet + its form patterns
    toast.scss          popup messages
    time-track.scss     TimeRangeTrack: imperative 24h drag rail (range/point)
  views/              ← screen-specific composition (one file per screen)
    home.scss  automations.scss  assistant.scss  settings.scss  login.scss
```

**The rule:** if a style could serve two screens it goes in `ui/`; if it only makes
sense on one screen it goes in that view's file. Never add a new top-level SCSS
file without adding it to the `style.scss` manifest.

**Scoping over specificity wars.** The global `<button>`/`<input>` bases are
neutral, so you rarely need to out-specific anything. View-specific rules are
scoped under the view's container id (`#assistant .chat-row`, not `.chat-row`).
Some long selectors (`#main-content #tab-content …`) out-rank the
shell rules — match that scoping if you override them, and never reach for
`!important`.

Alias classes (co-selectors, same styles):
`.add-range-btn` = `.btn-primary` · `.remove-btn` = `.btn-quiet` ·
`.assistant-section` = `.panel` · `.household-row` = `.panel-row` ·
`.assistant-view` = `.page-col`. **Use the right-hand names in new markup.**

---

## 1. Tokens (`ui/_tokens.scss`)

Never hard-code a color, spacing, radius, shadow, duration, or z-index — use the
custom property.

| Group | Tokens | Notes |
|---|---|---|
| Brand | `--color-primary(-light/-dark/…)` | iris — interactive only, never state |
| Status | `--color-success/error/warning/info` (+`-light/-dark`, `-rgba-10/40`) | on/off/caution/neutral |
| Surfaces | `--color-background`, `--color-surface`, `--color-surface-secondary`, `--color-surface-tertiary`, `--color-border(-light)` | ink page → plate → recessed control → raised row |
| Text | `--color-text-primary/secondary/tertiary/disabled/inverse` | tertiary is AA-tuned for raised surfaces |
| Device state | `--color-active-warm` (gold), `--color-active-cool` (dusk steel), `--color-on-fill(-muted/-faint)` | flat lamp fills — the `--gradient-*`/`--glow-*` names survive but resolve flat; see §2 |
| Geometry | `--radius-tile` 10px · `--radius-chip` 8px · `--radius-control` 8px · `--tap-target-min` 44px | plates, not blobs |
| Spacing | `--space-1…20` (8px scale), `--gap-*` | |
| Type | `--font-family-primary` (Archivo) + `--font-stretch-display` for display text · `--font-family-data` (IBM Plex Mono) for every live value · `--font-size-xs…4xl`, `--font-weight-*` | two materials: labels vs readings |
| Motion | `--duration-fast/normal/slow`, `--ease-in/out/in-out/bounce` | mechanical: 120–240ms ease-out; press = translateY(1px) |
| Shadow | `--shadow-sm…2xl`, `--shadow-modal`, `--shadow-lift` | lift = resting-card depth; modal = floating layers |
| Z | `--z-dropdown…notification` | never raw numbers |

SCSS breakpoint mixins (media queries can't read custom properties):
`@include mobile-only` (<640) · `desktop-up` (≥640) · `wide-up` (≥1000) ·
`wall-up` (≥1400). Import via `@use`-style `@import "../ui/tokens";` in any file
that needs them.

## 2. Color semantics — the four lamps ("Vesper", the house after dark)

Deep blue-green night ink as the ground; the room's lights are the only warmth
on the board: gold lamplight, sage like the plants, dusk steel, iris for the
hand of the user.

| Meaning | Paint | Where |
|---|---|---|
| **A light is on** | `--color-active-warm` flat fill (GOLD #e3b34f) | `.device-tile.cat-light.on`, `.cat-dimmable-light.on`, rail/house-bar lamps |
| **Another device active** | `--color-active-cool` flat fill (DUSK STEEL #6fa0c7) | `.device-tile.cat-blinds.on` |
| **Live / enabled / ok** | `--color-success` (SAGE #6cb387) | dots, switches, `.chip.on`, motion lamps |
| **Interactive / brand** | `--color-primary` (IRIS #8b96f8) | buttons, nav-active, focus, sliders, "you" accents |

State is a lamp: a flat fill and/or a dot — **never a gradient or a glow**.
Never paint a button gold/dusk-steel or a device state iris (the brand hue is
deliberately outside both state families). Text on any filled lamp uses
`--color-on-fill` (+`-muted/-faint`); the filled brand uses
`--color-text-inverse` — bone on iris fails AA. Ember (`--color-error`)
means *fault/destructive*. Every pair is WCAG-validated (DESIGN.md §2).

## 3. Elevation

- **Resting surfaces** (plates, panels, chips, cards): `--color-surface` +
  `1px solid --color-border` + `--shadow-lift` (hairline top light only).
- **Floating layers** (overlay sheet, lightbox, toasts): `--shadow-modal` /
  `--shadow-lg`.
- A lit tile's flat fill is a state lamp, not elevation — no shadows to match.

---

## 4. Buttons (`ui/buttons.scss`)

A bare `<button>` is **neutral** (transparent, inherits color, 40px min-height,
48px on phones, iris focus ring). Every visible button picks a variant:

```html
<button class="btn-primary"><i class="iconoir-plus"></i> New Automation</button>
<button class="btn-outline">Companion action</button>
<button class="btn-danger">Delete</button>
<button class="btn-quiet"><i class="iconoir-trash"></i> Remove</button>
<button class="btn-icon btn-primary"><i class="iconoir-send"></i></button>
```

- `.btn-primary` — THE filled call-to-action. **One per group**; full-width by
  default (touch-first). Add `.btn-inline` to size to content.
- `.btn-outline` — the companion/secondary action. Never render two filled
  primaries side by side.
- `.btn-danger` — filled destructive *confirmation* (e.g. "Delete this rule?").
- `.btn-quiet` — text+icon destructive/dismiss (sign out, trash, forget).
- `.btn-icon` — square 44px icon-only button; combine with a color variant.
- **Busy convention:** bindrjs can't bind `:disabled` (§10) — add/remove a
  `.busy` class instead (`opacity .6; pointer-events none`) and guard in the
  handler.

Segmented choice (2–4 exclusive options):

```html
<div class="toggle-group">
  <button class="toggle-button active">Auto</button>
  <button class="toggle-button">Manual</button>
</div>
```

`.toggle-button.active` keeps its filled/iris look even while the pointer is still resting on
it right after a click — the hover rule is scoped `:hover:not(:disabled):not(.active)` so it
never outranks `.active` on specificity (a plain `.toggle-button.active` and
`.toggle-button:hover:not(:disabled)` tie on class count; `:not(.active)` breaks that tie in
`.active`'s favor). Invisible on touch (no sustained `:hover` there) but visible on a mouse; the automation-creation flow (§9c) is the
heaviest user of this primitive in the app.

On/off switch (success = enabled):

```html
<button class="switch on" aria-label="Toggle rule"><span class="knob"></span></button>
```

## 5. Forms (`ui/forms.scss`)

```html
<div class="form-group">
  <label for="x_name">Name</label>
  <input id="x_name" type="text" />
</div>
```

- `.form-group` = label over control; `.form-group-inline` = one wrapping row.
- Text inputs, `<select>`, `<input type=range>`, checkbox/radio are styled at the
  element level — no class needed.
- Inputs stay ≥16px font on phones (iOS zoom) and cap at 500px wide on desktop
  (`.full-width` opts out).
- `.range-value` — bold numeric readout beside a slider.

## 6. Page scaffolding (`ui/layout.scss`)

Every screen mounts into the shell (`#main-content > #header + #tabs +
#tab-content`) and opens the same way:

```html
<div class="page-col my-view">
  <header class="page-head">
    <div class="ph-kicker">Rules</div>
    <h1 class="ph-title">What the house <em>does on its own.</em></h1>
    <p class="ph-lede">One-line plain-words description.</p>
  </header>
  <section class="panel"> … </section>
</div>
```

- `.page-col` — the single scrolling content column (max-width 1080 in-app).
- `.page-head` — kicker + display title (`em` takes the brand accent) + lede.
  **Desktop only**: on phones it's hidden globally (`ui/layout.scss`) — the shell
  header is the one title, since the editorial block duplicated it and cost
  ~150px a phone doesn't have.
- `.section-title` — uppercase micro-label heading a group (inside panels too).
- `.empty-state` — icon + line for "nothing here yet".

## 7. Panels, rows, pills (`ui/panels.scss`)

```html
<section class="panel">
  <p class="section-title">Household members</p>
  <p class="section-hint">Optional helper copy.</p>
  <div class="panel-row">
    <span class="icon-bubble sm"><i class="iconoir-user"></i></span>
    <span style="flex:1">Row content</span>
    <span class="state-dot on"></span>
    <button class="btn-quiet btn-inline"><i class="iconoir-trash"></i></button>
  </div>
</section>
```

- `.panel` — the resting content card (auto entrance animation inside
  `#tab-content`).
- `.panel-row` — recessed row on `--color-surface-tertiary`.
- `.pill` (+ `.pill-success` / `.pill-brand` / `.pill-outline`) — inline metadata
  chip (room name, count, "read-only", "established").
- `.icon-bubble` (+ `.sm/.lg/.brand`) — the round leading icon.
- `.state-dot` (+ `.on`) — live-state dot; pair its meaning with green=enabled.
- `.disclosure` — `<details>` group that folds secondary/infrequent controls away
  (overlay "Advanced", Settings "Add a member"): `summary` (icon + label +
  `.adv-chevron`) + `.disclosure-body`. `.overlay-advanced` is its alias.

## 8. Device tiles & sensor chips (`ui/tiles.scss`)

The Home wall. Tiles are **channel-driven**: `decorateDevice()` projects a device
into channels tagged `chip | slider | stepper | readout | none`, and the template
renders one control per channel — no per-category layout. Conventions:

- Root: `.device-tile cat-<category>` (+ `.on`, `.manual`, `.wide`, `.compact`).
- Anatomy: `.tile-inner > .tile-top (.tile-icon + .tile-edit) + .tile-body
  (.tile-name + .tile-meta) + .tile-controls`.
- **A tile earns its size** — `.compact` (light / door / blinds / dimmable /
  audio satellite) is a one-row plate (`--tile-min-height-compact`) that grows an
  extra row only for a live control: the lit dimmable's slider (hidden while
  off), the satellite's mic chip. Full-width switch row on phones, 2-up ≥640px.
  Same markup — the class regrids `.tile-inner` (`.tile-top` → `display:
  contents`), so `.tile-controls` must stay a direct child of `.tile-inner`.
- `.tile-lock` — the "Manual" badge; `.manual` also dashes the border.
- Channel controls: `.chip` (boolean pill — `.on` fills success, never brand),
  `.tile-slider`, `.stepper` with `.step` buttons, `.readout`
  (`.readout-val.reached` turns success).
- **Glanceable, not exhaustive**: the cooler is the reference — hero room-temp
  readout (setpoint as its label) + status line + fan/water chips; unit temp and
  the target stepper are overlay-only (`control: "none"` in `decorateDevice`).
  Same for the satellite: mic chip only; volume/flip/eco/battery live in the
  detail sheet's Controls section.
- In-room tile order is fixed (`sortTiles`): lights → blinds → doors → climate →
  speakers → cameras/media last — the same scan pattern in every room.
- Camera tiles are full-bleed: `.cam-wrap > img + .cam-who + .cam-health +
  .cam-label`. **Tap = fullscreen live lightbox** (`.cam-live`, §9); config is
  the ⋯ on `.cam-label`. The D-pad/nudge/preset vocabulary (`.cam-dpad`,
  `.cam-nudge`, `.cam-views`) is generic — shared by the tile bar and lightbox.
- Printer tile (`.cat-printer`, wide): status line + readouts (progress with the
  layer while a job is on, nozzle, bed). **Tap = the printer sheet**
  (`openPrinterSheet`, `.printer-sheet` in `ui/overlay.scss`): live camera, the
  job and its pause/cancel, temperatures, the G-code library, history. The camera
  `<img>` is attached imperatively, never bound.
- `.sensor-chip` — read-only reading: `.chip-head` + `.chip-reading` (state
  `.dot`, or `.th` with two `.metric`s). Chips render inside their room card's
  `.zone-sensors` foot (slim horizontal form there); tap = the sensor detail
  sheet via the headless sensors component. A battery board's chip ends with `.chip-batt` (`.low` amber, `.fault` red); its sheet opens with `.sensor-battery` (status item + `.batt-note` + hint).

Home layout (room cards, board grid, two-up ≥1000px) lives in
`views/home.scss` — tiles themselves don't know about the grid.

## 9. Detail overlay (`ui/overlay.scss`)

`overlayModal.open(templateHtml, sourceRect)` animates the sheet from the tapped
element. Content pattern:

```html
<div class="edit-container">
  <div class="overlay-header">
    <span class="oh-icon"><i class="iconoir-light-bulb-on"></i></span>
    <span class="oh-title">${name}</span>
  </div>
  <div class="form-group"> <label>Name</label> <input type="text" /> </div>
  <div class="device-setting">          <!-- recessed sub-group -->
    <p class="section-title">Controls</p> …
  </div>
  <details class="overlay-advanced">    <!-- installer/power-user controls -->
    <summary><i class="iconoir-settings"></i><span>Advanced</span>
      <i class="iconoir-nav-arrow-down adv-chevron"></i></summary>
    <div class="device-setting"> … </div>
  </details>
</div>
```

Also in the overlay vocabulary: `.toggle-group`/`.toggle-button` rows,
`.status-group > .status-item > .status-value` readouts, the 24-hour
`.time-bar.day-bar` + `.time-range` + `.hour-ticks.day-ticks` schedule,
`.operational-range` rows, the `.zone-manage > .zone-add-row + .zone-remove`
zone editor, the `.calibrate-setting` two-step flow, and the
`.noise-list > .noise-row` (name · switch · slider) pair used by the
voice-satellite "Sleep sounds" section. Keep content inside the
sheet (`maxHeight` + internal scroll) — never let it overflow.

**Fullscreen variant — the camera lightbox.** `openCameraLive` drives the same
sheet to the full viewport (`padding: {x:0, y:0}`); a `> .cam-live` root strips
the sheet chrome (black, no radius) and lays out stream + top bar (name ·
health · `.cam-live-close`) + bottom bar (who · PTZ controls), safe-area padded.
The sheet sits at `--z-modal` — above the fixed phone nav.

## 9b. Time track (`ui/time-track.scss`)

An imperative, non-bindrjs 24-hour rail (`src/components/time-range-track/time-range-track.ts`)
for the automation "between"/"before"/"after"/"at" time guard (`EFFECT_CREATION_REPAIR` D3). It is
**not** a bindrjs template component — a drag needs to paint on every `pointermove`, which a
Proxy-triggered template re-render can't do smoothly; see the file's header for the full reasoning
(the same "own a stable DOM subtree" pattern `media-enroll.ts` uses for its live
`<canvas>`/`<video>`, so none of DESIGN.md §7's re-render gotchas apply — there's no re-render).

```ts
import { TimeRangeTrack } from "../components/time-range-track/time-range-track";

new TimeRangeTrack(mountEl, {
  mode: "range", // or "point"
  value: { from: "07:00", to: "11:00" }, // "point" mode: { at: "21:30" }
  onChange: (v) => { /* v: {from,to} in range mode, {at} in point mode — "HH:MM" */ },
});
```

- Drag either handle, or (range mode) the filled window itself, to move the range. 15-minute snap
  applies on every path: pointer drag, `ArrowLeft`/`ArrowRight` on a focused handle (±15 min), and
  a typed native `type="time"` value all land on the same grid.
- A range where `from` lands after `to` wraps past midnight and renders as two fill segments
  (`.tt-fill[data-seg="a"]` + `[data-seg="b"]`, `.tt-fill--wrap`) — no special-case branch, it
  falls straight out of the `from > to` comparison.
- **Range mode enforces a minimum gap** (`EFFECT_CREATION_FOLLOWUPS.md` 1.3): `from`/`to` must
  stay at least one snap step (15 min) apart, measured the same forward/wrapped way the fill
  segments render by — a window landing exactly on that floor the wrapped way (e.g. `23:45 →
  00:00`) is legal, but `from === to` is not (the server's `between` evaluator,
  `dynamic-evaluate.ts`, can never match an equal-endpoint window — a silently dead rule). Every
  mutation path (handle drag, window-body drag, keyboard arrows, the native `type="time"` inputs,
  `setValue()`, the constructor's initial value) clamps whichever endpoint is actually moving
  toward its own last valid position — it never swaps which value is `from` vs `to`. Point mode
  has no second endpoint and is unaffected.
- `role="slider"` handles carry `aria-valuemin/valuemax/valuenow` + `aria-valuetext` (the `HH:MM`
  label, not the raw minutes) and are keyboard-operable. The paired native `type="time"` inputs
  below the rail are the precise/keyboard/screen-reader path — kept in sync both ways.
- `onChange` fires only on commit (a pointerup, an arrow-key step, or a committed input change) —
  never on every pixel of a drag, so a consumer that saves on change is never spammed mid-gesture.
- Public surface beyond the constructor: `setValue(value)` (a programmatic update — e.g. loading a
  different staged arm into the same mounted editor — that does not itself fire `onChange`) and
  `destroy()` (clears the mount; there is no document-level listener to unhook, since dragging uses
  `setPointerCapture` on the handle/fill itself).
- Demo: `/ui-kit.html` "Time track" section (range, point, and a wrapped 22:00→06:00 example).

## 9c. Progressive creation overlay

The recipe behind the automation-creation overlay (`create-automation-overlay.html` +
`create-automation.ts`) for any "compose one thing out of
several small choices, then save" flow, with one CTA:

```
<div id="my-flow" class="edit-container">
  <div class="overlay-header"> … </div>

  <div class="ca-section">                    <!-- one numbered step -->
    <p class="section-title">1 · When</p>
    <div class="form-group">
      <label>Based on</label>
      <div class="toggle-group">               <!-- segmented choice, not a <select> -->
        <button class="toggle-button" :class:active="…" :onclick="…">Sensor</button>
        <button class="toggle-button" :class:active="…" :onclick="…">Time of day</button>
      </div>
    </div>
  </div>

  <div class="device-setting"> … "Only when" (optional) …</div>  <!-- recessed sub-group -->

  <p class="ca-hint" :if="this.actions.computeHint(this.data)">${this.actions.computeHint(this.data)}</p>
  <button class="btn-primary" :class:busy="this.data.saving || !!this.actions.computeHint(this.data)"
    :onclick="this.actions.save(this.data)">Save</button>
</div>
```

- **One entry point, progressive disclosure.** Every step renders from the start (`.ca-section`
  → `.section-title` numbered headers give the step order); later steps just have nothing to act
  on yet. Gate a step's BODY on the previous step's answer with plain `:if` — don't invent a
  second CTA for "the advanced version" of the same thing.
- **Segmented `.toggle-group`/`.toggle-button` for every choice**, never a `<select>` for a
  handful of options — sidesteps the `:selected` limitation entirely (§14) and reads at a
  glance (see §4 for the `.active`-vs-hover specificity fix this flow's heavy use of the
  primitive surfaced).
- **Inline hint + `.busy` Save, not a toast, for "form incomplete."** A pure function
  (`computeHint(state)`) returns `''` when ready or the ONE sentence to show; drive `:if` on
  both the hint `<p>` and its sibling "preview" `<p>` from the SAME function so they're always
  mutually exclusive. Toasts stay reserved for a completed ACTION's result (saved / duplicate /
  "already staged") — see §10.
- **An imperative widget (a `TimeRangeTrack`, a map, anything bindrjs can't drive) mounts into
  an empty container div AFTER its gate reveals it**, from the SAME handler that flips the gate,
  on a `setTimeout(0)`, always `destroy()`-ing any previous instance first. Give the widget's
  own instance a MODULE-LEVEL (non-reactive) home, never a property on the bindrjs state object
  — DESIGN.md §7 explains why (a class instance is a plain object; bindrjs would recursively
  Proxy it, including whatever raw DOM elements it holds).
- **A "stage one, add another" list** (here: arms) is index-keyed, not keyed by a derived label
  string (two staged items can share a label) — `:foreach` without an explicit `:key` falls back
  to comparing the array's own object references, which is correct as long as every structural
  change (stage/remove/replace) reassigns the whole array.
- Read DESIGN.md §7 in full before writing one of these — the three newest gotchas there
  (unconditional reads for anything computed via a function call, `:innerHTML`'s one-shot
  compute, native-control resync) were all found building this exact overlay, and are easy to
  reintroduce in a similar flow.

## 10. Toasts (`ui/toast.scss`)

Use `PopupMessage` (`popup-message.ts`) — don't hand-roll; markup renders into
`#popup-message-container .toaster-container` with `from-top|from-bottom`.

## 10b. Loading states (`ui/loading.scss`)

The rule (DESIGN.md "Load / offline / failure"): **never flash an empty state
before the backend has answered once.** Pick the primitive by what's waiting:

| Situation | Primitive | Markup |
|---|---|---|
| First load of a region (list, grid, thread) | Skeleton shapes, calm pulse | `.sk-rows` + `.sk-row`/`.sk-line w35/w60/w75` (device grid has its richer `.device-tile.skeleton`) |
| Short in-place wait (refill, agent thinking, count check) | Dot triplet | `<span class="loading-dots"><i></i><i></i><i></i></span>` — inherits `currentColor` |
| In-flight ACTION | Stays on its trigger | `.busy` on the button (§4) + a label swap |
| App boot (bundle → auth → first sync) | Inline splash in `index.html` | `#boot-splash`, removed by `main.ts` when the login form or the app mounts |

Wire the skeleton to a `xxxLoading`/`xxxLoaded` bind flag that settles only when
the data is actually IN (see `loaded` in `views/harness/harness.ts`), and gate the
empty state on the same flag. Both primitives go static under
`prefers-reduced-motion`.

## 11. Navigation (`ui/nav.scss`)

One component, two shapes: fixed **bottom bar** on phones, slim fixed **top app
bar** on desktop (≥640px — brand nameplate · destination pills with an iris lamp
bar under the active one · connection status at the right edge; the shell
offsets by `$topbar-height`). To add a destination: add the item in
`nav-bar.constants.ts` and a view mount in `menu-content.ts`; the nav styles
need no changes. `.nav-refresh` is the connection-status affordance, not a tab.

---

## 12. Responsive & mobile rules

Mobile-first; base styles are the phone layout. Breakpoints: **640px** (desktop
shell + app bar), **1000px** (Home room cards two-up), **1400px** (wall density).

**The shell contributes no side padding on phones** — `#main-content` and
`#tab-content` are 0; each view owns the single **16px gutter** (home board,
hero, `.page-col`). Don't add a second layer back: 8+10+16 nested gutters once
ate 17% of a 390px screen.

Non-negotiables on phones:

1. **Clear the bottom nav** — it's fixed and ~100px tall. Scrolling views pad
   their bottom (`.home-dash` uses 120px); full-height views size with
   `calc(100dvh - …)` (keep the `100vh` fallback line before it).
2. **Safe areas** — bottom-anchored bars add
   `env(safe-area-inset-bottom)` (see `.chat-composer`, `#nav-bar`); the header
   pads `env(safe-area-inset-top)`.
3. **≥16px input font** (iOS zoom) — already global; don't undo it.
4. **Tap targets ≥ 44px** (`--tap-target-min`). When the visual must be smaller
   (tile `⋯`, stepper `±`, chips), expand the hit area with an invisible
   `&::before { position:absolute; inset:-Npx }` — no layout shift.
5. **Full-width primaries** — `.btn-primary` is full-width by default; stack
   action pairs vertically under 640px rather than shrinking labels.
6. `dvh` tracks the on-screen keyboard; use it for anything that must stay above
   the composer/keyboard.

## 13. Motion

- Shared keyframes in `ui/base.scss`: `rd-fade` (view entrance), `rd-rise`
  (content region entrance), `spin`, `pulse`.
- Views fade in on tab switch automatically (`#tab-content > div`); panels and
  cards rise in. Put entrance animations on **stable bind roots** so a data tick
  doesn't replay them (see DESIGN.md §7 — reassign-to-re-render).
- Presses use `transform: scale(0.97)`; state changes ~200ms `--ease-in-out`.
- Everything must respect `prefers-reduced-motion` — the global guard in
  `base.scss` covers you unless you use `!important` animations (don't).

## 14. bindrjs gotchas (the ones that bite stylists)

Full list in `DESIGN.md` §7. The three that matter when writing markup:

1. Loop variables substitute only before `.` or `)` — pass primitive property
   accesses to handlers.
2. Attribute binding can't drive `:selected`/`:disabled` (emits the bare attr
   even when false) — order `<option>`s so the right one is first; use a `.busy`
   class instead of `:disabled`.
3. Reassign (don't mutate) objects that gate `:if` regions to re-render them.
   Keep live `<canvas>`/`<video>` outside re-rendered regions (see
   `.enroll-card`).

---

## 15. Recipe: adding a new screen/tab

1. **Mount it**: add the item to `nav-bar.constants.ts` and its view to
   `menu-content.ts` (renders into `<div id="<your-id>">`).
2. **Three files** under `src/views/<name>/`: `<name>.ts` (Bind class),
   `<name>.html` (`?raw` template), `<name>.model.ts` (types). Convention in
   DESIGN.md §8.
3. **Template skeleton**: `.page-col` → `.page-head` → `.panel` sections built
   from §4–§10 primitives. Scope anything custom under your view id.
4. **Styles**: create `src/styles/views/<name>.scss`, add it to the `style.scss`
   manifest. Reach for tokens + ui/ classes first; a new view file should be
   mostly layout.
5. **Promote, don't fork**: if you're about to copy a rule from another view,
   move it to `ui/` (generic name + co-selector for the view's name) instead.
6. **Validate**: `npx playwright test` (stubbed backends — no services needed).
   Add your screen to `tests/visual/screens.spec.ts` so it's captured
   mobile + desktop, and eyeball: accent semantics (§2), on-surface contrast,
   tap targets, bottom-nav clearance.

## 16. Do / Don't

- **Do** use tokens for every color/space/radius/shadow/duration.
- **Do** keep one filled primary per action group; companion = `.btn-outline`.
- **Do** scope view styles under the view's container id.
- **Don't** hard-code hex, px radii, or z-index numbers.
- **Don't** paint device-state colors on interactive controls (or vice versa).
- **Don't** add drop shadows to resting tiles/panels ("to match the glow").
- **Don't** use `!important`; fix the scoping instead.
- **Don't** re-declare keyframes per component — they're in `ui/base.scss`.

## Sheets, tiles and small pieces

- **`.sheet-close`** — the round close button every detail sheet gets (rendered by `overlay-modal`, not by the sheet's template); Escape closes too. Hidden on the camera lightbox, which has its own.
- **`.tile-switch`** (`.switch.tile-switch`) — the power switch on a device tile (`device.hasPower`). The tile body opens the sheet; only visible controls act.
- **`.toggle-button.sheet-step` + `.sheet-step-value`** — a ± stepper inside a sheet: outlined keys (actions), mono value. A filled `.toggle-button.active` always means "selected".
- **`.room-confirm`** — the inline "¿Quitar este cuarto?" row in Settings → Cuartos (same idea as `.effect-confirm`).
- **`.hs-today`** — the house bar's one line from the agenda.
- **`.zone-presence`** — the folded room card's presence in words.
- **Time-range track** — the track reserves room above its rail for the value bubble; two bubbles that would collide merge into one («08:00 – 09:00»).
- **Folds in sheets** — `details.overlay-advanced > summary` + `.disclosure-body` («Ajustes del dispositivo», «Sonidos para dormir», «Calibración y diagnóstico»).

## Casa

- **`.casa` / `.room-list` / `.casa-row`** — the house as one list: `.rr-name`, `.rr-say` (the room's sentence; `.someone` = sage), `.rr-switch` (the room's lights; `.shown` where the room has one), `.rr-chev`; `.lit` = lamp bar; `.thing-row` = a roomless device. NB `.room-row` is Settings → Cuartos, a different component.
- **`.room-page` / `.room-head` / `.room-back`** — the open room; back is phone-only.
- **`.more-view` / `.more-row`** — the «Más» screen's rows (a `<button>` that opens a view, or an `<a>` that leaves the app); `.more-group` names a second card («Avanzado», the owner's links to the pages the services serve: memory, listen, senses, engineering, ops, Node-RED).
- **`#lists` `.lists-grid` / `.list-card` / `.list-item` / `.list-add`** (`views/lists.scss`) — the «Listas» screen: one `.panel` per list, each thing a full-width row button with a round check that takes it off the list, an input + `.btn-icon.btn-primary` to note a thing.
- **`#profiles` `.profiles-grid` / `.profile-card` / `.profile-way` / `.profile-note` / `.profile-name`** (`views/profiles.scss`) — the «Perfiles» screen: one `.panel` per member; a way is two sides with a rail between them (`.way-track.pos-left|pos-open|pos-right`, the knob sage once settled); each thing noted is a row with a quiet button that throws it out.
- **`#patterns` `.pat-page` / `.pat-filter` / `.pat-group` / `.pat-row` (`.pat-main`, `.pat-kind`, `.pat-evidence` with `.pat-dot.hit|miss`, `.pat-act`)** (`views/patterns.scss`) — the owner's «Patrones» screen (a row in «Más → Avanzado»): one `.panel`; filter pills (`.pill.pat-filter.active`), three groups (nada lo atiende · ya atendido and descartados quieter) of hairline-separated rows, one dot per counted chance (filled = hit, hollow = miss), «Descartar» as `.btn-outline.btn-inline`; on a phone the row wraps to title+when, evidence+button, kind.
- **`#batteries` `.bat-ranges` / `.bat-card` (`.bad`) / `.bat-pill` (`.bad|.warn|.good|.quiet`) / `.bat-stats` / `.bat-chart` (`.bat-plot > .bat-col > .bat-pair > .bat-slot.day|night > .bat-mark.up|down`) / `.bat-months`** (`views/batteries.scss`) — the owner's «Baterías» screen: one `.panel` per battery board, the diverging day/night chart (`--bat-day` amber, `--bat-night` blue, the chart's own colours), a month table past one month; on a phone every other date is hidden under the chart.
- **`#presence` `.pres-house` / `.pres-ranges` / `.pres-card` / `.pres-pill` (`.good|.out|.bad|.quiet`) / `.pres-stats` / `.pres-chart` (`.pres-day > .pres-track > .pres-seg.out|blip|wrong`)** (`views/presence.scss`) — the owner's «Presencia» screen: the house's line, then one `.panel` per member with one 24 h track per day of the stretches their phone did not answer (`--pres-out` blue, `--pres-blip` amber, the error colour for a silence while the person was seen inside).
