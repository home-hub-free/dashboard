---
title: Dashboard Design System
summary: Source of truth for the dashboard UI *principles* — four-lamp color semantics, elevation, core patterns, tap targets, SCSS architecture, bindrjs gotchas. Component catalog lives in UI-LIBRARY.md.
status: LIVE
owner: dashboard
updated: 2026-07-26
tags: [dashboard, design, ui]
---

# Dashboard Design System

## Index

- [1. Tokens](#1-tokens) — the CSS custom properties (color, space, type, radius)
- [2. Color semantics](#2-color-semantics) — the four-lamp palette and what each hue means
- [3. Elevation](#3-elevation) — the surface layers and shadow scale
- [4. Core patterns](#4-core-patterns) — every screen region, tile, and overlay, with source files
- [5. Tap targets](#5-tap-targets) — the 44px minimum hit-area rule
- [6. SCSS architecture & specificity caveats](#6-scss-architecture--specificity-caveats) — where styles live and how the cascade bites
- [7. bindrjs reactivity gotchas](#7-bindrjs-reactivity-gotchas) — the reactive-render traps stylists hit
- [8. Component file convention](#8-component-file-convention) — the .ts/.html/.model.ts triple
- [Validating changes](#validating-changes) — the Playwright screenshot workflow before you ship

Source of truth for the Home Hub dashboard UI **principles**. The component
catalog — every reusable class with markup snippets, plus the recipe for adding
a new screen — lives in [`UI-LIBRARY.md`](./UI-LIBRARY.md) (live gallery at
`/ui-kit.html` under `npm run dev`). Read both before redesigning any area, and
validate changes visually (see [Validating changes](#validating-changes)).

The dashboard is a touch-first, dark-mode home hub used on phones and laptops (no wall panel). Design priorities,
in order:

1. **Glanceability** — "what's on" must read in under a second from across a room.
2. **One-tap action** — the most common action (toggle a light) is a single tap.
3. **Calm** — warm, muted palette; motion is quick and subtle, never flashy.

---

## 1. Tokens

All design tokens live in `src/styles/ui/_tokens.scss` as CSS custom properties on
`:root`. **Never hard-code a color, radius, spacing, shadow, or duration** — use a
token so the system stays coherent.

- **Spacing** — 8px base scale (`--space-1`…`--space-20`) plus aliases
  (`--space-xs`…`--space-2xl`) and `--gap-*`. The board's rhythm is three steps:
  `--space-2` WITHIN a group (tiles in a grid, instruments in a header),
  `--space-3` BETWEEN siblings (sensor/rail chips, board gap), `--space-4/5`
  BETWEEN room cards — the card boundary always gets the biggest gap. Icon↔label
  inside one control uses `--gap-icon` (6px, the only sub-scale gap). Raw px is
  allowed only for 1–3px optical nudges and derived constants (commented inline).
- **Typography — two materials.** **Archivo** (variable, local woff2 in
  `public/Fonts/Tablero/`) is the label/UI face; display text (room names, screen
  titles, tile names) additionally sets `font-stretch: var(--font-stretch-display)`
  (≈122% — the width axis is the voice). **IBM Plex Mono**
  (`--font-family-data`) sets every LIVE VALUE — temps, %, counts, times — with
  `"tnum" 1`; a reading must be visibly different material from its label. No
  letterspaced-uppercase eyebrows anywhere; small uppercase mono is allowed only
  as a *data label* (speaker tags, badges), never as a section header.
- **Radius** — generic `--radius-xs`…`--radius-full`, plus the semantic geometry the
  board runs on: `--radius-tile` (10px, device plates + overlay sheet),
  `--radius-chip` (8px, chips / smaller cards), `--radius-control` (8px,
  inputs / buttons / toggle segments). Plates, not blobs.
- **Motion — mechanical.** `--duration-*` (120–400ms), `--ease-out` default.
  Press = `transform: translateY(1px)` (a switch throw) — never scale, never a
  hover lift. Entrances are a quick 200–260ms rise; reduced-motion is honored.
- **Z-index** — use the `--z-*` scale, never raw numbers.
- **`--tap-target-min: 44px`** — the WCAG minimum interactive size. Every tappable
  control must meet it (see [Tap targets](#5-tap-targets)).

---

## 2. Color semantics

Dark mode, **"Vesper"** — the house after dark, seen from its control room.
Deep blue-green night ink as the ground (`--color-background` #0b0f11), cool
plates (`--color-surface` #151b1f, `--color-surface-secondary` #10161a,
`--color-surface-tertiary` #1e262c), cool bone ink (`--color-text-primary`
#e7edf2). The room's lights are the only warmth on the board. The walls are
flat — **no ambient gradients, no glows, no gradient fills anywhere**. State is
shown as INDICATOR LAMPS: a flat color fill and/or a small dot. (The
`--gradient-*`/`--glow-*` token names survive for compat but resolve to flat
fills / flat inset rings.)

**Four distinct accent meanings — keep them separate:**

| Meaning | Token | Where |
|---|---|---|
| **A light is on** (illumination) | `--color-active-warm` (**gold** #e3b34f — lamplight in a dark house) | `.cat-light.on`, `.cat-dimmable-light.on`, room-rail/house-bar lamps |
| **Another device is active** (e.g. blinds open) | `--color-active-cool` (**dusk steel** #6fa0c7) | `.cat-blinds.on` |
| **Live / enabled / ok** | `--color-success` (**sage** #6cb387 — the plants) | `.switch.on`, boolean chips, motion lamps, WS dot |
| **Interactive / brand** | `--color-primary` (**iris** #8b96f8) | app-bar active lamp, buttons, focus rings, sliders |

A device-state fill must never read the same as an interactive control. Gold and
dusk steel are reserved for device state; iris is the brand/interaction color —
deliberately outside both the warm and cool state families so a control can never
be misread as state. **Do not paint buttons dusk-steel or device states iris.**

State/status colors use the semantic set: `--color-success` (on / detected /
enabled), `--color-error` (off / danger / remove), `--color-warning`,
`--color-info`.

**Text on filled accent surfaces** uses `--color-on-fill` (near-black night ink)
and its muted variants — verified ≥6.6:1 on the gold, dusk-steel and success
fills. The same rule covers the iris brand fill via `--color-text-inverse`:
**bone text FAILS on the brand fill** — filled buttons always use the dark ink.

### Contrast (WCAG AA)
Body/status text must clear **4.5:1** on its background. The gotcha: text that
passes on the page background can fail on a *raised* surface. `--color-text-tertiary`
is tuned (#94a4b0; 6.8:1 on surface, 6.0:1 on the tertiary surface) — if you darken
it, re-check on-surface contrast. `--color-text-secondary` (≈10:1 on surface) is the
safe choice for on-surface helper/status copy. The whole Vesper pair set was
validated numerically (every text pair ≥4.5, on-fill pairs ≥5.5, non-text UI ≥3).

---

## 3. Elevation

Two tiers, applied consistently:

- **Resting surfaces** (device plates, sensor chips, automation/assistant cards) are
  **flat: `background: --color-surface` + `1px solid --color-border`, no shadow.**
- **Floating layers** (detail overlay, toasts) carry a real shadow:
  `--shadow-modal` for the overlay sheet, `--shadow-lg`/`--shadow-md` for transient
  popups.

A lit tile is a flat lamp fill — never add a glow or drop shadow to signal state.

---

## 4. Core patterns

### App bar (`ui/nav.scss`, `ui/layout.scss`)
Desktop (≥640px) chrome is a slim fixed **top bar**: brand nameplate · destination
pills (active = raised pill + iris lamp bar underneath) · connection status at the
right edge. The full viewport width below it belongs to content (the shell offsets
by `$topbar-height`). Phones keep the fixed **bottom bar** (thumb reach).

### Room cards + room rail (`views/home.scss`, `views/home/devices/`)
The board's **signature**: every room is a bounded CARD — header instruments on
top (name · temp/humidity mono readout · motion lamp · "N on" · "Lights off"
while lit), device plates inside, and **the room's own sensor chips along the
card's foot** (tap = the sensor detail sheet). The room is the ONE place to find
everything about the room; zones with only sensors still render as cards. On
≥1000px the cards flow in **two CSS columns** (`.zone-flow { columns: 2 }`, cards
`break-inside: avoid`, Pinned and Cameras `column-span: all` — a 4-up shortcut
strip and side-by-side live views) so a folded room beside a tall one never
leaves a row-sized void; phones stack them. On the wall panel
(≥1400px) the board doesn't just widen: the **glance tier** steps up — room and
tile names, live readouts and the cooler hero grow a size, one-row plates get
taller (`--tile-min-height-compact` 68px) and the between-card gap steps to
`--space-5` (see the `wall-up` block in `views/home.scss`).

The room's **state comes first** inside its card: sensor chips sit right under the name, then the devices; a folded card says the presence in words in its header. The header count is lights only («1 luz encendida»).

The board grows its finding tools with the house (`TOOLS_AT`/`RAIL_AT` in `devices.ts`): search / only-on / fold appear from 12 devices, the room rail from more than 6 cards. When shown: above the board sits the sticky **room rail** — three board tools first (search,
**On** = only what's running, **fold/unfold every room**), then switch-plate room
tabs (Pinned → rooms in registry order → Cameras), each with a lamp dot that
lights gold when the room has lights on. Tap = expand + scroll to that card. The
rail's trailing edge fades (mask) as the overflow affordance for a long room
list; room order itself is edited in **Settings → Rooms**. The same jump-rail idiom heads Settings
(`.settings-rail`); both rails compose the shared `.rail-chip` plate
(`ui/nav.scss` — geometry, plate look, 44px touch expansion), while type voice
stays per-view (Home's chips carry room names → display voice; Settings chips
are quiet labels). On phones the header's env readout shows only while the card
is collapsed (the chips carry it when open) so room names never truncate.

### Pinned strip (`views/home/devices/pins.service.ts`)
Per-member shortcuts: the device sheet's "Pin to the top of Home" switch stores
device ids in the signed-in user's `prefs.pins` (hub `PATCH /auth/users/:id` —
NB the hub replaces the whole prefs blob; always spread the existing prefs). The
Pinned group renders first on the board, per login — the wall panel's login is
the wall's pin set.

### House bar (`views/home/status/`)
One slim instrument row atop Home: date · today's next agenda entry · "N lights on" lamp readout with a
house-wide **All off** · live weather. No greeting, no clock — a control board
doesn't say good afternoon, it tells you whether the house is settled.

### Load / offline / failure (table stakes)
First load renders **skeleton plates** (calm opacity pulse, no shimmer) until the
initial resync settles (`sync:done` on the bus) — never flash an empty state before
the hub has answered once. While the socket is down, the shell shows the slim
`.hub-offline` banner (ws:status). Device writes stay optimistic with revert +
a toast that names what failed.

### Device tile (`ui/tiles.scss`, `views/home/devices/`)
**One tap rule (2026-11-29): tapping a tile OPENS it** — a camera its live view, everything
else its sheet. Whatever acts at a tap is a visible control on the tile: the **power switch**
(`.tile-switch`, on tiles with one on/off-able actuator — `hasPower`), the cooler's chips, the
mic chip, a lit dimmable's slider. The tile body never toggles. A tile is **titled by its kind**
("Luz", "Bocina") when its name only repeats the room's or a sibling's (`titleTiles`), and a
sensor chip likewise ("Presencia"); in the Pinned strip the room is appended ("Luz · Cocina"). Tiles are **channel-driven**:
`decorateDevice()` projects each device into channels, each tagged with a `control`
(`chip` / `slider` / `stepper` / `readout` / `none`), and the template renders
generically — no per-category layout. Lit tiles get the gold/dusk-blue fill + glow +
the on-fill text treatment. `manual` lock shows as a dashed border.

**A tile earns its size — three tiers.**
- **Compact** (`.compact` — light, door, blinds, dimmable, audio satellite): a
  one-row plate (icon · name+status · ⋯, `--tile-min-height-compact`) that grows
  an extra row only for a *live* control — a lit dimmable's brightness slider
  (hidden while off), the satellite's mic chip. On phones a compact plate is a
  full-width switch row; ≥640px they tile 2-up. The tier is category-stable so a
  toggle never reshuffles the grid.
- **Wide** (cooler): a full-width band with the glance hierarchy below.
- **Media** (camera, camera-equipped satellite): full-width live view.

**A tile is glanceable, not exhaustive.** The cooler is the reference case: one hero
readout (room temp, with the setpoint as its label), one status line ("Cooling ·
fan + water"), and the fan/water chips — the unit temp and the target stepper are
demoted to the detail overlay (`control: "none"` in `decorateDevice`). The satellite
follows the same rule: the tile keeps only the mic chip (privacy is immediate) and
a "Low battery" note when true; volume / camera flip / eco / battery % live in the
detail sheet's **Controls** section. Follow that hierarchy before adding a fourth
data point to any tile.

**One scan order in every room** (`sortTiles` in `devices.ts`): lights → blinds →
doors → climate → speakers → cameras/media last — findability comes from the
pattern repeating room after room (the Pinned strip keeps the member's own order).

### Camera tile & lightbox (`ui/tiles.scss`, `ui/overlay.scss`)
Tap = **fullscreen live lightbox** (`openCameraLive` → `.cam-live`): the stream
edge-to-edge on black, name/health up top, "who is here" + the PTZ D-pad and
saved-view chips along the bottom, safe-area padded. Config is behind the **⋯ on
the cam label** (hub edit sheet, or the tune overlay for vision-only cams) —
watching is the tile's primary action, matching every other tile where tap = act,
⋯ = configure.

### Sensor chip (`ui/tiles.scss`, room-card foot in `views/home/devices/`)
Sensor chips live **inside their room's card** (`.zone-sensors` — slim horizontal
instruments under a hairline). Boolean sensors show a state dot (`.on` → success);
temp/humidity show two metrics; any other sensor kind (a custom probe) shows one
reading with the unit the hub forwarded (`decorateSensor` in `devices.ts`). Tap = the sensor detail sheet (rename, zone,
calibration, radar debug) — the sensors component (`views/home/sensors/`) stays
mounted **headless** to own that sheet and mirror live calibration progress into
it; the chips render from the store via the devices template. (The old bottom
`#sensors.env-band` is retired.)

### Detail overlay (`ui/overlay.scss`, `overlay-modal.ts`)
**Control first, setup behind one fold.** A device sheet opens on what you do with the device (its controls, then Automático/Manual); pin, name, room, mounting options and routine hours live in the «Ajustes del dispositivo» fold, a sensor's installer tools in «Calibración y diagnóstico». Rooms are only picked here — they are added, ordered and removed in Ajustes → Cuartos, which asks before removing. Every sheet has the same close button (`.sheet-close`, top-right) and closes on Escape. In a sheet a **filled** key means "this option is selected"; an action (the ± stepper) is **outlined**.

A floating sheet that animates open from the tapped element's rect to a near-full
viewport rect, with `maxHeight` + internal `overflow: scroll` (never let content
overflow the sheet). Header = round icon + title. Form rows are `.form-group`
(label + control). Sub-settings sit on a recessed `.device-setting` surface.
Under `prefers-reduced-motion` the sheet appears/disappears **in place** — no
grow-from-rect choreography (overlay-modal.ts skips it; overlay.scss zeroes the
matching transitions) — which also keeps headless geometry tests deterministic.

### Buttons
Primary = filled `--color-primary`. A companion/secondary action is **outlined**
(transparent bg, `--color-primary-light` text, border) — never two filled primaries
side by side. Full-width on phones only; ≥640px they size to content
(`align-self: flex-start` inside column-flex panels) — a button is a control, not
a banner. All buttons honor `--tap-target-min`; press = `translateY(1px)`.

### Assistant chat panel (`views/assistant/`, `styles/views/assistant.scss`)
Two panes: conversation history (left) + the open transcript with the composer (right); narrow
screens show one pane at a time (`.chat-panel.pane-chat`) with a back button, and hide the
editorial page-head so the composer stays above the fixed bottom nav. History is per-member
(hub `/assistant/chats` scopes to the login) and includes satellite threads the member started —
voice rows carry a **room chip** (`.chat-zone`), the composer's live thread a success dot. Bubbles:
user = recessed + iris right edge; Aura = background tier, left-aligned. Old chats open read-only
(`ended` badge + resume hint). The stale hero `.voice-talk` styles were removed from the old
redesign layer — `#assistant` owns the compact composer now. Gotcha: iconoir's `send-diagonal`
mask-icon is broken upstream (zero-size clipPath rect → invisible); use `iconoir-send`.

### Automations list (`views/automations/`)
One card per target device (round device icon + name), with each rule as a recessed
row carrying a **live enabled dot + left accent** (success when enabled, muted gray
+ dimmed when disabled). Rule sentences are generated in `automations-list.service.ts`.

---

## 5. Tap targets

Every interactive control must have a ≥44px (`--tap-target-min`) hit area. Where the
*visual* element is intentionally smaller (the tile `⋯`, the cooler `±` steppers,
the cooler chips), expand the **hit area** with an invisible `::before { position:
absolute; inset: -Npx }` rather than enlarging the glyph — this avoids layout shift.

---

## 6. SCSS architecture & specificity caveats

`src/styles/style.scss` is the single entry manifest. Two layers:

- **`src/styles/ui/`** — the UI library (tokens → base → buttons/forms →
  layout/nav → panels/tiles/overlay/toast). Generic and reusable; new screens
  are built from these. Catalog: [`UI-LIBRARY.md`](./UI-LIBRARY.md).
- **`src/styles/views/`** — one file per screen (home, automations, assistant,
  settings, login) holding only that screen's composition and one-offs.

If a rule could serve two screens it belongs in `ui/`; single-screen rules go in
the view file. Never add a top-level SCSS file without registering it in the
`style.scss` manifest.

The old global button reset (auto-primary paint + mobile `width:100%`) is gone —
a bare `<button>` is now **neutral** and every visible button opts into a
`.btn-*` variant. Two caveats survive:

- The **app shell** (`ui/layout.scss`) still lays out `#tab-content` with legacy
  id-scoped rules; the modern surfaces out-rank them with
  `#main-content #tab-content …` selectors — match that scoping if you override
  (e.g. the Home grid rules in `views/home.scss`).
- Scope view-specific styles under the view's container id (`#assistant .chat-row`)
  rather than escalating with `!important`.

---

## 7. bindrjs reactivity gotchas

The dashboard renders via `bindrjs` (external npm dep; templates are `.html?raw`
strings with `{{ }}`/`${ }` interpolation and `:`-prefixed directives). Watch for:

- **A keyed `:foreach` that SHRINKS can throw mid-rebind** (bindrjs 1.5.1). When a
  nested list loses most of its items (the Home name filter, "On only"), the
  rebind pass recomputes a handler for an already-detached element, bindrjs's own
  error wrapper then dies on `undefined.trim()`, and the exception aborts the rest
  of the pass — so the first groups update and the rest keep stale tiles — AND it
  escapes the event handler, so nothing after the assignment runs. Reproduced at
  94 tiles at any delay after load; an identical second assign ~40ms later paints
  correctly. Pattern: `devices.ts` `setGroups()` — assign inside try/catch, then
  verify the rendered count against the expected one on a short timer and assign
  once more if they disagree.

- **Loop variables substitute only when followed by `.` or `)`.** When passing a
  loop item to a handler, pass primitive property accesses (`channel.deviceId`,
  `channel.key`) — not the bare loop var followed by a comma — or the substitution
  silently breaks. See the channel-control handlers in `devices.html`/`devices.ts`.
- **Attribute binding can't reliably drive `:selected`** (it emits `selected=""` even
  for false). Order `<option>`s so the intended value is first and let the browser
  auto-select it (see `zones.service.ts` `zoneOptions`).
- **Reassign to re-render gated branches.** A child that gates rendering must be
  *reassigned* (`obj.current = {…}`), not mutated in place, for the dependent template
  region to re-render. Leaf inputs that gate nothing can mutate in place.
- **A template expression must read every field it might need UNCONDITIONALLY, before
  any branching.** bindrjs tracks a binding's dependencies by recording whichever
  reactive properties actually got read the last time it was evaluated — it does not
  accumulate across evaluations, and a `state.device && isValid(state)`-style
  short-circuit means `isValid`'s reads (and thus that dependency) never register while
  `device` is still falsy. The bug this produces is specific and easy to miss: the
  binding updates correctly the FIRST time each branch is taken, then goes stale for
  exactly the field it skipped reading on an earlier pass. Fix: read every field the
  function could ever touch into a local *before* any `if`, so the Proxy `get` (and the
  dependency it records) always happens, regardless of which branch runs. See
  `create-automation.ts`'s `computeHint`/`computePreview`/`isSetToValid` — caught live via
  a screenshot of the staged-arms flow (EFFECT_CREATION_REPAIR Phase 5), not a failing
  assertion.
- **`:innerHTML="expr"` computes exactly ONCE and never reacts again** — unlike `:if`,
  `:class`, `:attr`, and `${}` text interpolation (which all run through the same
  tracked recompute path), bindrjs's innerHTML handler is invoked directly from its
  constructor, outside the dependency-collection wrapper, so it never gets ANY
  dependencies recorded. It still paints the right value the first time (so nothing
  *looks* broken in a quick check) — it just never updates again for the lifetime of
  that element, even while a `:foreach` row right next to it updates fine. Reserve
  `:innerHTML` for content that's genuinely fixed once rendered (or that only lives
  inside a `:foreach` row, which gets recreated wholesale — a fresh one-time compute —
  whenever the underlying array element changes); use plain `${}` interpolation for
  anything that must stay live (plain text only — no nested markup). See
  `create-automation.ts`'s `computePreview` doc comment for the live repro.
- **A native `<select>`/`<input>`'s `:value="expr"` only ever calls `setAttribute`,
  which the BROWSER stops honoring once the control is "dirtied"** (the user has
  interacted with it, or it's been set via `.value=` at all) — a later reactive update
  meant to clear/reset the field lands on the attribute but never shows on screen. This
  only bites controls a handler resets WHILE THEY STAY MOUNTED (a `<select>` reused
  across picks, a number input reused after "stage this arm" clears it) — a control that
  only ever gets set once, at creation, never hits it. Fix: give the control an `id` and
  set its live `.value` PROPERTY directly from the resetting handler (`create-automation.ts`'s
  `syncNativeControls`), the same "reach into the DOM" pattern `TimeRangeTrack`/
  `media-enroll.ts` already use for what bindrjs can't drive.

---

## 8. Component file convention

Each UI piece is three files: `<name>.ts` (class + logic + `Bind`/`Component`),
`<name>.html` (imported `?raw`), `<name>.model.ts` (state + WS event types). Views
live under `src/views/`, shared chrome under `src/components/`.

---

## Validating changes

There is no design tool in the loop — validate visually. The dashboard fetches all
state from the hub; for isolated UI work, run the Vite dev server and drive it headless
with Playwright, stubbing the API routes (`get-devices`, `get-sensors`,
`get-effects-dynamic`, `get-zones`) with representative fixtures. Screenshot Home
(mobile + desktop), Automations, Assistant, and an open detail overlay, and check:
visual hierarchy, the gold/dusk/sage/iris separation, on-surface text contrast, tap-target
sizes, and transitions.
