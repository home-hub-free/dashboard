// The automation-creation controller.
// ONE progressive-disclosure flow: When (trigger)
// -> Do (action) -> Only when (optional per-arm guard) -> staged arms -> Save. A simple
// one-arm rule never needs to touch the "staged arms" concept at all (arms.length stays 0
// and Save posts a single-arm rule directly); tapping
// "Add another action" stages the current Do/guard as arm N and clears the editor for the
// next one, growing a multi-arm rule — same
// underlying `trigger + arms` contract (D7), same builder semantics, one authoring surface.
//
// automations-list.ts keeps ownership of opening/closing the overlay and the actual
// save (POST + optimistic-close + duplicate pre-check, per Phases 1/3) — this file owns
// the overlay's OWN state shape, field handlers, staged-arm bookkeeping, and the
// `CreateAutomationState -> Effect` builder.
//
// TIME-TRACK MOUNTING: the overlay's content is rendered by bindrjs setting
// `.content.innerHTML` to the WHOLE template string once per open (see overlay-modal.ts);
// after that, this template's own `:if`/`:foreach` regions react normally (bindrjs's usual
// fine-grained reactivity — DESIGN.md §7 applies to THOSE). A `TimeRangeTrack` is a plain,
// non-bindrjs DOM subtree (time-range-track.ts's own header explains why), so it is mounted
// imperatively into an empty container div AFTER the container appears in the DOM: every
// handler that flips a gate revealing a time-track container (choosing the "Time of day"
// trigger, choosing a time-of-day guard op) schedules a mount on a `setTimeout(0)` (the gate
// itself renders synchronously, but a deferred tick is the documented, defensive pattern for
// this codebase — see the plan's executor brief) and always `destroy()`s any previous
// instance first, so flipping a gate back and forth never leaves two live instances or a
// stale one pointing at a detached node. Instances live in the module-level `tracks` registry
// (NOT on `CreateAutomationState`) because a class instance is a plain object and bindrjs's
// reactive layer recursively Proxies every plain-object property it's handed — wrapping a
// TimeRangeTrack (and, transitively, the raw DOM elements it holds) in a Proxy is exactly the
// kind of foot-gun overlay-modal.ts's own `teardownTimer`/`onCloseHook` module-level `let`s
// already sidestep for the same reason.

import { Device } from "../../home/devices/devices.model";
import { Sensor } from "../../home/sensors/sensors.model";
import { showToaster } from "../../../components/popup-message/popup-message";
import {
  TimeRangeTrack,
  type TimeRangeTrackPointValue,
  type TimeRangeTrackRangeValue,
} from "../../../components/time-range-track/time-range-track";
import { Arm, ArmCondition, Effect, EffectOp, SetAction, Trigger } from "../automations.model";
import { Channel, deviceChannels } from "../../home/devices/channels";
import { canonicalEffect } from "../effect-canonical";
import {
  type SentenceData, actionText, categoryLabel, channelName, effectSentence, guardText,
} from "./automations-list.service";

export type CATriggerMode = "sensor" | "time";
export type CAGuardType = "none" | "time" | "dow";
export type CATimeOp = "before" | "after" | "between";
export type CADow = "weekday" | "weekend";

export type CATargetOption = { device: Device; label: string };
export type CASensorOption = { sensor: Sensor; label: string };
/** One automatable channel of the picked device — the "Do" step is driven by these
 * (channel-driven, so a custom device with its own declared channels needs no code). */
export type CAChannelOption = { key: string; label: string; kind: "boolean" | "number"; unit: string; min: number; max: number };

/** A committed action + its optional guard — one row in the "first match wins" arms list. */
export type CAStagedArm = {
  device: Device;
  valueToSet?: string; // the channel key being set
  channelKind?: "boolean" | "number";
  channelLabel?: string;
  setTo: any;
  guardType: CAGuardType;
  timeOp?: CATimeOp;
  timeFrom?: string;
  timeTo?: string;
  dow?: CADow;
  /** Pre-rendered human summary for the staged-arms row (innerHTML — may carry <strong>). */
  label: string;
};

export type CreateAutomationState = {
  // Context — fixed for the whole session (computed once at open time).
  allTargets: CATargetOption[]; // every actuatable device (D4), pre-labeled
  targets: CATargetOption[]; // allTargets narrowed by targetFilter (what the <select> shows)
  targetFilter: string; // type-to-narrow for a large fleet (hidden below SHOW_TARGET_FILTER_AT)
  sensorOptions: CASensorOption[]; // every sensor, pre-labeled

  // WHEN (trigger)
  triggerMode: CATriggerMode | null;
  sensor: Sensor | null;
  time: string; // "HH:MM" — time trigger
  sensorBool: boolean | null; // boolean-sensor predicate (Active/Inactive) — single-arm only
  valueToCheck: "temp" | "humidity" | null; // value-sensor predicate field
  comparison: "higher-than" | "lower-than"; // D9: mandatory, defaults "higher-than"
  threshold: string; // value-sensor predicate threshold (text, coerced at build time)

  // DO (the arm currently being edited/staged) — channel-driven: pick a device, then
  // (when it has several) a channel; the control is chosen by the channel's kind.
  device: Device | null;
  channelOptions: CAChannelOption[]; // the device's automatable channels
  valueToSet?: string; // the chosen channel key (auto-picked when there's only one)
  channelKind: "boolean" | "number" | null;
  channelLabel: string;
  /** The action control must SAY which part of the device it sets («Sonidos para dormir»,
   *  «Ventilador») — true for every channel except a device's plain on/off (`power`/`value`),
   *  where «Hacer: Encender / Apagar» already says everything. */
  channelNamed: boolean;
  channelUnit: string;
  channelMin: number;
  channelMax: number;
  setTo: any;

  // ONLY WHEN (the current arm's optional guard)
  guardType: CAGuardType;
  timeOp: CATimeOp | null;
  timeFrom: string;
  timeTo: string;
  dow: CADow | null;

  // Staged arms (D8: index-keyed identity; tap-to-edit; ✕ removes by index).
  arms: CAStagedArm[];
  /** Which `arms[]` index the editor currently holds (null = composing a brand-new arm). */
  editingIndex: number | null;

  /** In-flight guard for the Save button (D5) — set by automations-list.ts around the POST. */
  saving?: boolean;

  /** Row id of the EXISTING rule this session is editing (the list's ✎ on a rule with
   *  several actions or a guard) — Save then replaces that rule in place via /update-effect
   *  instead of adding a new one. null = authoring a new rule. */
  editId: number | null;
  /** The edited rule's on/off state, carried through the replace unchanged. */
  editEnabled: boolean;
};

// ---------------------------------------------------------------------------
// Time-track mounting — module-level registry (see file header for why this can't
// live on CreateAutomationState).
// ---------------------------------------------------------------------------

const tracks: { when: TimeRangeTrack | null; guard: TimeRangeTrack | null } = { when: null, guard: null };

function mountWhenTrack(state: CreateAutomationState): void {
  const el = document.getElementById("ca-when-time-mount");
  if (!el) return;
  tracks.when?.destroy();
  tracks.when = new TimeRangeTrack(el, {
    mode: "point",
    value: { at: state.time || "08:00" },
    onChange: (trackValue) => {
      state.time = (trackValue as TimeRangeTrackPointValue).at;
    },
  });
}

function mountGuardTrack(state: CreateAutomationState): void {
  const el = document.getElementById("ca-guard-time-mount");
  if (!el || !state.timeOp) return;
  tracks.guard?.destroy();
  if (state.timeOp === "between") {
    tracks.guard = new TimeRangeTrack(el, {
      mode: "range",
      value: { from: state.timeFrom || "08:00", to: state.timeTo || "09:00" },
      onChange: (trackValue) => {
        const range = trackValue as TimeRangeTrackRangeValue;
        state.timeFrom = range.from;
        state.timeTo = range.to;
      },
    });
  } else {
    tracks.guard = new TimeRangeTrack(el, {
      mode: "point",
      value: { at: state.timeFrom || "08:00" },
      onChange: (trackValue) => {
        state.timeFrom = (trackValue as TimeRangeTrackPointValue).at;
      },
    });
  }
}

/** Overlay `onClose` hook (every close path — Save success, backdrop, superseded-by-another-
 *  overlay) — releases both tracks so a stale instance never lingers into the next session. */
export function destroyCreateAutomationTracks(): void {
  tracks.when?.destroy();
  tracks.when = null;
  tracks.guard?.destroy();
  tracks.guard = null;
}

// ---------------------------------------------------------------------------
// Native-control resync — a SEPARATE gotcha from the time-track mounting above, worth its
// own note: bindrjs's `:value="expr"` binding (there is no dedicated "value" handler type —
// it falls through to the generic `attr` one) only ever calls `element.setAttribute("value",
// x)`. Per the HTML spec, that only updates what a <select>/<input> DISPLAYS while the
// control's "dirty value flag" is still false — i.e. before the user has ever picked/typed
// into it. Once they have, the browser's own live value takes over and further
// `setAttribute` calls are silently ignored (they still land, just not visibly). So a
// PROGRAMMATIC reset of `state.device`/`state.setTo`/`state.threshold` (stageArm's
// resetEditor, editArm loading a different arm, setDevice/setSensor clearing the
// now-irrelevant value for a freshly picked device/sensor) updates the reactive state
// correctly, but can leave the on-screen control showing a stale, already-dirtied value —
// caught the same way as the dependency-tracking bug above (a Playwright screenshot, not an
// assertion). Fixed the same way DOM-owning code elsewhere in this codebase (TimeRangeTrack
// itself, media-enroll.ts's live video/canvas) handles a case bindrjs's own reactivity
// can't: reach into the DOM directly and set the LIVE `.value` PROPERTY (not the attribute).
// These three are the only native form controls this flow ever resets out from under the
// user (the rest are custom `.toggle-button`s, which correctly re-render from `:class:active`
// every time since there's no separate browser-native "dirty" value to fight).
function syncNativeControls(state: CreateAutomationState): void {
  const sensorSel = document.getElementById("ca-sensor-select") as HTMLSelectElement | null;
  if (sensorSel) sensorSel.value = state.sensor?.id ?? "null";

  const deviceSel = document.getElementById("ca-device-select") as HTMLSelectElement | null;
  if (deviceSel) deviceSel.value = state.device?.id ?? "null";

  const setToInput = document.getElementById("ca-setto-input") as HTMLInputElement | null;
  if (setToInput) setToInput.value = state.setTo === null || state.setTo === undefined ? "" : String(state.setTo);

  const thresholdInput = document.getElementById("ca-threshold-input") as HTMLInputElement | null;
  if (thresholdInput) thresholdInput.value = state.threshold ?? "";
}

// ---------------------------------------------------------------------------
// Target/sensor labeling (D4) — actuatable-only targets, "Name — zone (category)" ONLY when
// the name is ambiguous within the filtered list; sensors always "Name — zone".
// ---------------------------------------------------------------------------

/** The channels an automation may set on a device: every writable non-sensor
 * channel — EXCEPT the voice satellite, whose only automatable channel is the
 * master sleep-sounds toggle (locked decision 4; volume/mic/eco/flip are things a
 * person sets on the bocina, not something a rutina should flip behind their back,
 * and a pre-noise satellite has nothing automatable — SATELLITE_SLEEP_SOUNDS 6.9).
 * A device with nothing here is never offered as a target (buildTargetOptions), and
 * the builder always NAMES the channel it sets (`channelNamed`), so a bocina reads
 * «Sonidos para dormir: Encender / Apagar», never a bare «Encender / Apagar». */
export function automatableChannels(device: Device): CAChannelOption[] {
  if (device.deviceCategory === "camera") return [];
  let channels: Channel[] = deviceChannels(device).filter((channel) => channel.writable && channel.role !== "sensor" && channel.kind !== "enum");
  if (device.deviceCategory === "voice-satellite") {
    channels = device.value?.noise !== undefined ? channels.filter((channel) => channel.key === "noise") : [];
  }
  return channels.map((channel) => ({
    key: channel.key,
    label: channelName(channel.key) || channel.label,
    kind: channel.kind as "boolean" | "number",
    unit: channel.unit === "C" ? "°C" : channel.unit ?? "",
    min: channel.min,
    max: channel.max,
  }));
}

/** Below this many targets the plain <select> is fine; above it, a type-to-narrow box. */
export const SHOW_TARGET_FILTER_AT = 12;

/** "cuarto cocina" / "sin cuarto" — the room half of a picker label. */
const roomLabel = (zone: string | undefined): string => ((zone || "").trim() ? `cuarto ${(zone || "").trim()}` : "sin cuarto");

export function buildTargetOptions(devices: Device[]): CATargetOption[] {
  const eligible = devices.filter((device) => automatableChannels(device).length > 0);
  const nameCounts = new Map<string, number>();
  eligible.forEach((device) => nameCounts.set(device.name, (nameCounts.get(device.name) || 0) + 1));
  return eligible.map((device) => {
    const ambiguous = (nameCounts.get(device.name) || 0) > 1;
    const room = roomLabel(device.zone);
    const label = ambiguous
      ? `${device.name} · ${room} (${categoryLabel(device.deviceCategory)})`
      : `${device.name} · ${room}`;
    return { device, label };
  });
}

export function buildSensorOptions(sensors: Sensor[]): CASensorOption[] {
  // A who-is-home sensor («Ana en casa») belongs to no room: its name says it all.
  return sensors.map((sensor) => ({ sensor, label: sensor.sensorType === "home" ? sensor.name : `${sensor.name} · ${roomLabel(sensor.zone)}` }));
}

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

export function emptyCreateAutomationState(devices: Device[], sensors: Sensor[]): CreateAutomationState {
  const allTargets = buildTargetOptions(devices);
  return {
    allTargets,
    targets: allTargets,
    targetFilter: "",
    sensorOptions: buildSensorOptions(sensors),

    triggerMode: null,
    sensor: null,
    time: "08:00",
    sensorBool: null,
    valueToCheck: null,
    comparison: "higher-than", // D9
    threshold: "",

    device: null,
    channelOptions: [],
    valueToSet: undefined,
    channelKind: null,
    channelLabel: "",
    channelNamed: false,
    channelUnit: "",
    channelMin: 0,
    channelMax: 100,
    setTo: null,

    guardType: "none",
    timeOp: null,
    timeFrom: "08:00",
    timeTo: "09:00",
    dow: null,

    arms: [],
    editingIndex: null,
    saving: false,
    editId: null,
    editEnabled: true,
  };
}

// ---------------------------------------------------------------------------
// WHEN handlers
// ---------------------------------------------------------------------------

export function setTriggerMode(mode: CATriggerMode, state: CreateAutomationState): void {
  state.triggerMode = mode;
  if (mode === "time") {
    setTimeout(() => mountWhenTrack(state), 0);
  } else {
    tracks.when?.destroy();
    tracks.when = null;
  }
}

export function setSensor(id: string, state: CreateAutomationState): void {
  const opt = state.sensorOptions.find((option) => option.sensor.id === id);
  state.sensor = opt ? opt.sensor : null;
  // A different sensor may have a different type — the predicate fields are meaningless
  // until re-chosen against the new sensor.
  state.sensorBool = null;
  state.valueToCheck = null;
  state.threshold = "";
  syncNativeControls(state); // the threshold input may still be mounted (same sensor type)
}

export function setSensorBool(value: boolean, state: CreateAutomationState): void {
  state.sensorBool = value;
}
export function setValueToCheck(value: "temp" | "humidity", state: CreateAutomationState): void {
  state.valueToCheck = value;
}
export function setComparison(value: "higher-than" | "lower-than", state: CreateAutomationState): void {
  state.comparison = value;
}

// ---------------------------------------------------------------------------
// DO handlers
// ---------------------------------------------------------------------------

/** Type-to-narrow the device <select> (a 90-device fleet is unusable as a flat list). */
export function filterTargets(text: string, state: CreateAutomationState): void {
  const needle = (text || "").trim().toLowerCase();
  state.targetFilter = text || "";
  state.targets = needle ? state.allTargets.filter((option) => option.label.toLowerCase().includes(needle)) : state.allTargets;
  syncNativeControls(state);
}

export function setDevice(id: string, state: CreateAutomationState): void {
  const opt = state.allTargets.find((option) => option.device.id === id);
  state.device = opt ? opt.device : null;
  state.channelOptions = opt ? automatableChannels(opt.device) : [];
  // One automatable channel → it IS the action (a light's power, a dimmable's
  // brightness); several → the user picks (cooler fan/water/target).
  applyChannel(state, state.channelOptions.length === 1 ? state.channelOptions[0].key : undefined);
  state.setTo = null;
  syncNativeControls(state); // the "set to" input may still be mounted (same device shape)
}

export function setBool(value: boolean, state: CreateAutomationState): void {
  state.setTo = value;
}

/** Pick which of the device's channels this action sets. */
export function setChannel(key: string, state: CreateAutomationState): void {
  applyChannel(state, key);
  state.setTo = null;
  syncNativeControls(state);
}

function applyChannel(state: CreateAutomationState, key: string | undefined): void {
  const ch = key ? state.channelOptions.find((option) => option.key === key) : undefined;
  state.valueToSet = ch?.key;
  state.channelKind = ch?.kind ?? null;
  state.channelLabel = ch?.label ?? "";
  state.channelNamed = !!ch && ch.key !== "power" && ch.key !== "value";
  state.channelUnit = ch?.unit ?? "";
  state.channelMin = ch?.min ?? 0;
  state.channelMax = ch?.max ?? 100;
}

// ---------------------------------------------------------------------------
// ONLY WHEN (guard) handlers
// ---------------------------------------------------------------------------

export function setGuardType(guard: CAGuardType, state: CreateAutomationState): void {
  state.guardType = guard;
  if (guard !== "time") {
    // Require an explicit op pick again next time "Time of day" is chosen, rather than
    // silently resurrecting whatever op/track was live before — simpler to reason about
    // than trying to keep a torn-down track's state coherent across the round-trip.
    state.timeOp = null;
    tracks.guard?.destroy();
    tracks.guard = null;
  }
}

export function setTimeOp(op: CATimeOp, state: CreateAutomationState): void {
  state.timeOp = op;
  setTimeout(() => mountGuardTrack(state), 0);
}

export function setDow(weekday: CADow, state: CreateAutomationState): void {
  state.dow = weekday;
}

// ---------------------------------------------------------------------------
// Validity helpers (also drive inline hints / disabled Save — 5.2, D9, D10)
// ---------------------------------------------------------------------------

// NOTE on the pattern below: every one of these functions is called FROM a template
// expression (`:if`/`:class`/`${}`), never assigned to a stored field — bindrjs auto-tracks
// a handler's dependencies from whichever reactive properties actually got READ (via the
// Proxy `get` trap) during its most recent evaluation, and REPLACES the tracked set each
// time (it does not accumulate across calls). A `state.device && isSetToValid(state)`-style
// short-circuit therefore has a real, empirically-caught failure mode: on the FIRST call
// where `state.device` is still null, `isSetToValid` (and the fields it reads) never runs
// at all, so those fields aren't in the dependency set yet — and if `device` doesn't change
// again for a while (e.g. it flips non-null once, then only `setTo` changes afterward), the
// handler can go stale for exactly the field that just changed. Caught live via a Playwright
// screenshot of the staged-arms flow: the "Review & save" preview showed "1 action staged"
// with a leftover device phrase after 2 arms were already staged. Fix: read every field this
// function could ever need into a local BEFORE any branching, so the Proxy `get` (and thus
// the tracked dependency) always happens unconditionally, on every single call.

function isSetToValid(state: Pick<CreateAutomationState, "device" | "valueToSet" | "setTo" | "channelKind">): boolean {
  const device = state.device;
  const valueToSet = state.valueToSet;
  const setTo = state.setTo;
  const channelKind = state.channelKind;
  if (!device || !valueToSet || !channelKind) return false;
  // Channel-driven: a boolean channel wants on/off (the satellite's master
  // sleep-sounds toggle included — a free number would be read as OFF by the
  // firmware's "1"/"true" parse, SATELLITE_SLEEP_SOUNDS 6.9 M5); a number channel
  // wants a numeric level/setpoint.
  if (channelKind === "boolean") return setTo === true || setTo === false;
  return setTo !== null && setTo !== undefined && setTo !== "" && !isNaN(Number(setTo));
}

function isGuardValid(state: Pick<CreateAutomationState, "guardType" | "timeOp" | "dow">): boolean {
  const guardType = state.guardType;
  const timeOp = state.timeOp;
  const dow = state.dow;
  if (guardType === "time") return !!timeOp;
  if (guardType === "dow") return !!dow;
  return true;
}

/** Whether the CURRENT Do/guard editor can be staged as an arm right now (also gates the
 *  "Add another action" / "Save arm" button — D10: an incomplete guard can't silently
 *  collapse to "Always"). */
export function canStageArm(state: CreateAutomationState): boolean {
  const device = state.device;
  const setToOk = isSetToValid(state); // unconditional — see the file-section note above
  const guardOk = isGuardValid(state);
  return !!device && setToOk && guardOk;
}

function guardHint(guardType: CAGuardType): string {
  if (guardType === "time") return "Elige antes de, después de o entre en «Solo si», o regrésalo a Siempre.";
  if (guardType === "dow") return "Elige entre semana o fin de semana en «Solo si», o regrésalo a Siempre.";
  return "";
}

/** '' = ready to save. Non-empty = the inline hint to show, with Save disabled (5.2: inline
 *  hints, not toasts, for incomplete/invalid state). */
export function computeHint(state: CreateAutomationState): string {
  // Unconditional reads — see the file-section note above.
  const triggerMode = state.triggerMode;
  const time = state.time;
  const sensor = state.sensor;
  const sensorBool = state.sensorBool;
  const valueToCheck = state.valueToCheck;
  const threshold = state.threshold;
  const armsLength = state.arms.length;
  const device = state.device;
  const guardType = state.guardType;
  const setToOk = isSetToValid(state);
  const guardOk = isGuardValid(state);

  if (!triggerMode) return "Elige con qué se activa esta rutina.";

  if (triggerMode === "time") {
    if (!time) return "Elige una hora.";
  } else {
    if (!sensor) return "Elige un sensor.";
    // The sensor's own predicate only matters while the rule is (or might become) a single
    // arm — once "Add another action" has staged anything, the rule branches by guard alone
    // (matches the multi-arm contract: bare trigger, no per-arm sensor-value condition).
    if (armsLength === 0) {
      if (sensor.type === "boolean") {
        if (sensorBool === null) return "Elige si es cuando hay alguien o cuando no hay nadie.";
      } else {
        if (!valueToCheck) return "Elige qué revisar: temperatura o humedad.";
        if (threshold === "" || isNaN(Number(threshold))) return "Escribe el número con el que se compara.";
      }
    }
  }

  const doStarted = !!device;

  if (armsLength === 0) {
    // No arm staged yet — the current editor IS the (only) arm; it must be complete.
    if (!doStarted) return "Elige un dispositivo.";
    if (!setToOk) return "Elige qué debe hacer.";
    if (!guardOk) return guardHint(guardType);
    return "";
  }

  // One or more arms already staged — Save can fire on those alone. The current editor is
  // optional, but a PARTIALLY filled one can't be silently dropped on the floor.
  if (doStarted) {
    if (!setToOk) return "Termina esta acción o toca Cancelar para dejarla fuera.";
    if (!guardOk) return guardHint(guardType);
  }
  return "";
}

/** Whether the «Revisar y guardar» section (preview + Save) is shown yet. The builder is
 *  progressive: until the rule has a trigger AND an action there is nothing to review, so
 *  the sheet shows only the quiet "what's next" hint and no Save button at all. A trigger
 *  exists once its kind is chosen (and, for a sensor, the sensor itself); an action exists
 *  once a device is picked or at least one action is already in the list. From then on the
 *  section stays put — Save is merely disabled, with the hint, while a detail is missing. */
export function reviewReady(state: CreateAutomationState): boolean {
  // Unconditional reads — see the file-section note above.
  const triggerMode = state.triggerMode;
  const sensor = state.sensor;
  const device = state.device;
  const armsLength = state.arms.length;
  const hasTrigger = triggerMode === "time" || (triggerMode === "sensor" && !!sensor);
  return hasTrigger && (!!device || armsLength > 0);
}

/** Live one-line summary of what Save will do right now — the form's "Review" surface
 *  (no separate step; this line updates as the user fills in fields). PLAIN TEXT ONLY — no
 *  `<strong>`/markup: the template renders this via `${}` INTERPOLATION, not `:innerHTML`.
 *  That's not a style choice, it's load-bearing: bindrjs's `:innerHTML` handler computes
 *  itself exactly ONCE, straight from `HTMLBindHandler.compute()`, OUTSIDE the
 *  `_reactive.collect()` wrapper that every other binding type (`:if`, `:class`, `${}`
 *  interpolation, `:attr`) goes through in `computeAndRebind` — so it never gets ANY
 *  dependencies recorded and never recomputes again after its first paint, even though nothing
 *  about it *looks* different from a `${}` interpolation in the template source. Caught the
 *  same way as the two bugs above: a screenshot showed this exact line frozen at "1 action
 *  staged" after a second arm was staged (the live `.ca-arm-row` list — driven by `:foreach`,
 *  which IS wired through `computeAndRebind` — correctly showed 2). `${}` interpolation is the
 *  one binding type here proven to update live; giving up the bold device name is the price
 *  of using it instead of `:innerHTML`. */
export function computePreview(state: CreateAutomationState): string {
  // Unconditional reads — see the file-section note above. The sentence is built from the
  // very rule Save would post (buildCreateEffect), so every field that rule depends on is
  // read here, before any branching.
  const reads = [
    state.arms.length, state.device, state.valueToSet, state.channelKind, state.setTo, state.editingIndex,
    state.triggerMode, state.time, state.sensor, state.sensorBool, state.valueToCheck, state.comparison,
    state.threshold, state.guardType, state.timeOp, state.timeFrom, state.timeTo, state.dow,
  ];
  const data = sentenceData(state);
  const hint = computeHint(state);
  if (hint || !reads.length) return ""; // incomplete — the template shows the hint instead
  try {
    return effectSentence(data, buildCreateEffect(state), false);
  } catch {
    return "";
  }
}

/** The devices + sensors this session knows, for the sentence generators (they need both to
 *  tell «la luz Cocina» from the sensor/room «Cocina»). */
function sentenceData(state: Pick<CreateAutomationState, "allTargets" | "sensorOptions">): SentenceData {
  return {
    devices: state.allTargets.map((option) => option.device),
    sensors: state.sensorOptions.map((option) => option.sensor),
  };
}

// ---------------------------------------------------------------------------
// Staged-arm bookkeeping (D8)
// ---------------------------------------------------------------------------

type ArmFields = Pick<
  CAStagedArm,
  "device" | "valueToSet" | "channelKind" | "channelLabel" | "setTo" | "guardType" | "timeOp" | "timeFrom" | "timeTo" | "dow"
>;

function currentArmFields(state: CreateAutomationState): ArmFields {
  return {
    device: state.device!,
    valueToSet: state.valueToSet,
    channelKind: state.channelKind ?? undefined,
    channelLabel: state.channelLabel,
    setTo: state.setTo,
    guardType: state.guardType,
    timeOp: state.timeOp ?? undefined,
    timeFrom: state.timeFrom,
    timeTo: state.timeTo,
    dow: state.dow ?? undefined,
  };
}

/** Structural equality for D8's "identical arm already staged" guard — same device/value/
 *  guard, regardless of how the value was typed in (coerced, like effect-canonical.ts). */
function armsMatch(first: ArmFields, second: CAStagedArm): boolean {
  if (first.device.id !== second.device.id) return false;
  if ((first.valueToSet || "") !== (second.valueToSet || "")) return false;
  if (coerce(first.setTo) !== coerce(second.setTo)) return false;
  if (first.guardType !== second.guardType) return false;
  if (first.guardType === "time") {
    if (first.timeOp !== second.timeOp) return false;
    if (first.timeOp === "between") return first.timeFrom === second.timeFrom && first.timeTo === second.timeTo;
    return first.timeFrom === second.timeFrom;
  }
  if (first.guardType === "dow") return first.dow === second.dow;
  return true; // 'none' — device/value/guardType already matched
}

/** One staged action as a short line, in the same words the rule list uses (the shared
 *  generators in automations-list.service.ts): «Poner la luz Cocina al 40% (de 06:00 a
 *  10:00)». An unguarded action says «(siempre)». Carries <strong> — rendered via innerHTML. */
function armLabel(arm: ArmFields, data: SentenceData): string {
  const action = actionText(data, armSetAction(arm), true);
  const guards = guardConditions(arm).map((condition) => guardText(data, condition, true));
  return `${action.charAt(0).toUpperCase()}${action.slice(1)} (${guards.join(", ") || "siempre"})`;
}

function resetEditor(state: CreateAutomationState): void {
  state.device = null;
  state.channelOptions = [];
  applyChannel(state, undefined);
  state.setTo = null;
  state.guardType = "none";
  state.timeOp = null;
  state.timeFrom = "08:00";
  state.timeTo = "09:00";
  state.dow = null;
  state.editingIndex = null;
  tracks.guard?.destroy();
  tracks.guard = null;
  syncNativeControls(state);
}

/** "Add another action" (fresh arm) / "Save arm" (editingIndex set) — stages or replaces,
 *  blocking a structural duplicate of an already-staged arm with a toast (D8). */
export function stageArm(state: CreateAutomationState): void {
  if (!canStageArm(state)) return; // belt — the button is .busy-gated on the same check
  const fields = currentArmFields(state);
  const collides = state.arms.some((cAStagedArm, index) => index !== state.editingIndex && armsMatch(fields, cAStagedArm));
  if (collides) {
    showToaster({ from: "bottom", message: "Esa acción ya está en esta rutina", timer: 2200 });
    return;
  }
  const staged: CAStagedArm = { ...fields, label: armLabel(fields, sentenceData(state)) };
  if (state.editingIndex !== null) {
    const next = [...state.arms];
    next[state.editingIndex] = staged;
    state.arms = next; // reassign — re-renders the staged-arms :foreach (DESIGN.md §7)
  } else {
    state.arms = [...state.arms, staged];
  }
  resetEditor(state);
}

/** Tap-to-edit (D8): loads a staged arm's fields back into the editor. */
export function editArm(index: number, state: CreateAutomationState): void {
  const arm = state.arms[index];
  if (!arm) return;
  state.device = arm.device;
  state.channelOptions = automatableChannels(arm.device);
  applyChannel(state, arm.valueToSet);
  state.setTo = arm.setTo;
  state.guardType = arm.guardType;
  state.timeOp = arm.timeOp ?? null;
  if (arm.timeFrom) state.timeFrom = arm.timeFrom;
  if (arm.timeTo) state.timeTo = arm.timeTo;
  state.dow = arm.dow ?? null;
  state.editingIndex = index;
  if (arm.guardType === "time" && arm.timeOp) {
    setTimeout(() => mountGuardTrack(state), 0);
  } else {
    tracks.guard?.destroy();
    tracks.guard = null;
  }
  syncNativeControls(state);
}

/** ✕ on a staged row — removes by index (D8); cancels the edit in progress if it targeted
 *  this row, and keeps `editingIndex` pointed at the same logical arm otherwise. */
export function removeArm(index: number, state: CreateAutomationState): void {
  state.arms = state.arms.filter((_, position) => position !== index);
  if (state.editingIndex === index) {
    resetEditor(state);
  } else if (state.editingIndex !== null && state.editingIndex > index) {
    state.editingIndex -= 1;
  }
}

/** Abandon an in-progress edit without altering the staged list. */
export function cancelArmEdit(state: CreateAutomationState): void {
  resetEditor(state);
}

// ---------------------------------------------------------------------------
// Effect builder (D7: byte-identical POST contract). Single-arm vs multi-arm is decided
// purely by `arms.length` at the moment Save is pressed.
// ---------------------------------------------------------------------------

/** Coerce a form value (often a string) to the typed boolean | number. Duplicated (not
 *  imported) from automations-list.ts's private helper of the same name/behavior — sharing
 *  it would mean this file and automations-list.ts importing from each other (a real
 *  circular-import risk, since automations-list.ts imports the handlers/builder from HERE).
 *  Both copies are tiny and side-effect-free; if the coercion rule ever changes, grep for
 *  `function coerce(` to update both. */
function coerce(value: any): boolean | number {
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (value === "true") return true;
  if (value === "false") return false;
  const number = Number(value);
  return isNaN(number) ? (value as any) : number;
}

function primaryChannel(category: string | undefined): string {
  switch (category) {
    case "light":
    case "door":
      return "power";
    case "dimmable-light":
      return "brightness";
    case "blinds":
      return "position";
    case "evap-cooler":
      return "fan"; // multi-channel; real cooler arms carry valueToSet
    case "voice-satellite":
      return "noise"; // the only automatable channel — the master sleep-sounds toggle
    default:
      return "value";
  }
}

function valueChannel(field: string | undefined): string {
  if (field === "temp") return "temperature";
  if (field === "humidity") return "humidity";
  return field || "value";
}

function comparisonToOp(comparison: string | undefined): EffectOp {
  return comparison === "higher-than" ? "gt" : comparison === "lower-than" ? "lt" : "eq";
}

function armSetAction(arm: ArmFields): SetAction {
  const channel = arm.valueToSet || primaryChannel(arm.device.deviceCategory);
  return { nodeId: arm.device.id, channel, value: coerce(arm.setTo) };
}

function guardConditions(pick: Pick<CAStagedArm, "guardType" | "timeOp" | "timeFrom" | "timeTo" | "dow">): ArmCondition[] {
  if (pick.guardType === "time" && pick.timeOp) {
    return pick.timeOp === "between"
      ? [{ kind: "time", op: "between", from: pick.timeFrom || "", to: pick.timeTo || "" }]
      : [{ kind: "time", op: pick.timeOp, from: pick.timeFrom || "" }];
  }
  if (pick.guardType === "dow") {
    return [{ kind: "dow", days: pick.dow === "weekend" ? [0, 6] : [1, 2, 3, 4, 5] }];
  }
  return [];
}

export function buildCreateEffect(state: CreateAutomationState): Effect {
  const isMultiArm = state.arms.length > 0;

  const sensorChannel = (sensor: Sensor): string =>
    sensor.type === "value" ? valueChannel(state.valueToCheck ?? undefined) : "presence";

  const trigger: Trigger =
    state.triggerMode === "time"
      ? { source: "time", at: String(state.time || "") }
      : { source: "sensor", nodeId: state.sensor!.id, channel: sensorChannel(state.sensor!) };

  if (!isMultiArm) {
    const set = armSetAction(currentArmFields(state));
    // The "Only when" guard is always offered once a device is picked, REGARDLESS of arm
    // count (D1's progressive disclosure doesn't gate it on going multi-arm) — a single-arm
    // rule can legitimately want BOTH the trigger's own predicate AND a guard ("when motion
    // is Active, turn on the light, but only between 18:00 and 23:00"). Folding only the
    // predicate in and silently dropping a configured guard here would be exactly the kind
    // of silent-wrong-behavior bug this whole plan exists to kill.
    const guardConds = guardConditions(currentArmFields(state));
    if (state.triggerMode === "time") {
      // A time-kind guard layered on a time TRIGGER is redundant with the trigger's own
      // `at` (the rule already fires at an exact instant) — keep only a dow guard, which
      // is still meaningful ("at 22:00, weekdays only").
      const dowOnly = guardConds.filter((condition) => condition.kind === "dow");
      return { trigger, arms: [{ when: dowOnly, set }], enabled: true };
    }
    // Single-arm sensor rule: fold the trigger's own predicate into the one arm's guard
    // — the rule only fires on the matching edge —
    // AHEAD of any additional time/dow guard the user configured.
    const sensor = state.sensor!;
    const channel = sensorChannel(sensor);
    const op: EffectOp = sensor.type === "value" ? comparisonToOp(state.comparison) : "eq";
    const value = sensor.type === "value" ? coerce(state.threshold) : coerce(state.sensorBool);
    const condition: ArmCondition = { kind: "sensor", nodeId: sensor.id, channel, op, value };
    return { trigger, arms: [{ when: [condition, ...guardConds], set }], enabled: true };
  }

  // Multi-arm: the staged list, plus the current editor IF it holds a complete, not-yet-
  // staged (or being-edited) arm — Save never silently drops a filled-in action.
  const finalArms: ArmFields[] = [...state.arms];
  if (state.device && isSetToValid(state) && isGuardValid(state)) {
    const current = currentArmFields(state);
    if (state.editingIndex !== null) finalArms[state.editingIndex] = current;
    else finalArms.push(current);
  }
  const arms: Arm[] = finalArms.map((arm) => ({ when: guardConditions(arm), set: armSetAction(arm) }));
  return { trigger, arms, enabled: true };
}

// ---------------------------------------------------------------------------
// Editing an EXISTING rule in the builder (the list's ✎ on a rule the focused edit sheet
// can't hold: several actions, or an action with a time/day condition).
//
// The builder can only author a subset of what the hub's `trigger + arms` contract allows
// (no state conditions, no arbitrary day sets, one condition per action…), so "open it
// pre-filled" is only honest when the pre-filled builder would save back EXACTLY the rule
// that was opened. `stateFromEffect` therefore proves it: it projects the rule into builder
// state, runs that state through the very same `buildCreateEffect` Save uses, and compares
// the canonical forms (effect-canonical.ts — the hub's own identity rule). Any difference →
// null → the list shows no ✎ for that rule, rather than an editor that would silently
// rewrite parts of it.
// ---------------------------------------------------------------------------

const HHMM = /^\d{2}:\d{2}$/;
const sameDays = (days: number[], want: number[]): boolean =>
  [...new Set(days.map(Number))].sort((first, second) => first - second).join(",") === want.join(",");

type GuardFields = Pick<CAStagedArm, "guardType" | "timeOp" | "timeFrom" | "timeTo" | "dow">;

/** An action's conditions as the builder's single optional guard — null when they are
 *  something the builder has no control for. */
function guardFromConditions(when: ArmCondition[]): GuardFields | null {
  if (when.length === 0) return { guardType: "none" };
  if (when.length !== 1) return null;
  const condition = when[0];
  if (condition.kind === "time") {
    if (!HHMM.test(condition.from)) return null;
    if (condition.op === "between") {
      if (!condition.to || !HHMM.test(condition.to)) return null;
      return { guardType: "time", timeOp: "between", timeFrom: condition.from, timeTo: condition.to };
    }
    return { guardType: "time", timeOp: condition.op, timeFrom: condition.from };
  }
  if (condition.kind === "dow") {
    if (sameDays(condition.days, [1, 2, 3, 4, 5])) return { guardType: "dow", dow: "weekday" };
    if (sameDays(condition.days, [0, 6])) return { guardType: "dow", dow: "weekend" };
  }
  return null;
}

/** One stored arm as builder arm fields — null when its device is gone, its channel is not
 *  one a rutina may set, or its conditions don't fit a guard. */
function armFieldsFrom(arm: Arm, when: ArmCondition[], state: CreateAutomationState): ArmFields | null {
  const device = state.allTargets.find((option) => option.device.id === arm.set.nodeId)?.device;
  if (!device) return null;
  const channel = automatableChannels(device).find((option) => option.key === arm.set.channel);
  const guard = guardFromConditions(when);
  if (!channel || !guard) return null;
  return {
    device,
    valueToSet: channel.key,
    channelKind: channel.kind,
    channelLabel: channel.label,
    setTo: arm.set.value,
    ...guard,
  };
}

/** Project a stored rule into pre-filled builder state, or null when the builder cannot
 *  reproduce it exactly (see the section note). Two shapes:
 *   - every action goes into the «Acciones» list with the editor left empty (any rule
 *     whose trigger carries no predicate of its own — the several-actions case);
 *   - a single action whose conditions restate the trigger's own sensor edge («cuando hay
 *     alguien…») plus at most one guard is loaded straight into the editor. */
export function stateFromEffect(effect: Effect, devices: Device[], sensors: Sensor[]): CreateAutomationState | null {
  if (effect.id == null || !Array.isArray(effect.arms) || !effect.arms.length) return null;
  const state = emptyCreateAutomationState(devices, sensors);
  state.editId = effect.id;
  state.editEnabled = effect.enabled !== false;

  const trigger = effect.trigger;
  if (trigger.source === "time") {
    if (!HHMM.test(trigger.at)) return null;
    state.triggerMode = "time";
    state.time = trigger.at;
  } else {
    const sensor = sensors.find((sensor) => sensor.id === trigger.nodeId);
    if (!sensor) return null;
    state.triggerMode = "sensor";
    state.sensor = sensor;
  }

  const data = sentenceData(state);
  const staged = effect.arms.map((arm) => armFieldsFrom(arm, arm.when, state));
  if (staged.every((arm): arm is ArmFields => !!arm)) {
    state.arms = (staged as ArmFields[]).map((arm) => ({ ...arm, label: armLabel(arm, data) }));
  } else if (effect.arms.length === 1 && trigger.source === "sensor" && state.sensor) {
    const arm = effect.arms[0];
    const isEdge = (condition: ArmCondition): condition is Extract<ArmCondition, { kind: "sensor" }> =>
      condition.kind === "sensor" && condition.nodeId === trigger.nodeId && condition.channel === trigger.channel;
    const edge = arm.when.find(isEdge);
    const fields = edge ? armFieldsFrom(arm, arm.when.filter((condition) => condition !== edge), state) : null;
    if (!edge || !fields) return null;
    if (state.sensor.type === "boolean") {
      if (typeof edge.value !== "boolean") return null;
      state.sensorBool = edge.value;
    } else {
      state.valueToCheck = trigger.channel === "temperature" ? "temp" : trigger.channel === "humidity" ? "humidity" : null;
      state.comparison = edge.op === "lt" ? "lower-than" : "higher-than";
      state.threshold = String(edge.value);
    }
    state.device = fields.device;
    state.channelOptions = automatableChannels(fields.device);
    applyChannel(state, fields.valueToSet);
    state.setTo = fields.setTo;
    state.guardType = fields.guardType;
    state.timeOp = fields.timeOp ?? null;
    if (fields.timeFrom) state.timeFrom = fields.timeFrom;
    if (fields.timeTo) state.timeTo = fields.timeTo;
    state.dow = fields.dow ?? null;
  } else {
    return null;
  }

  // The proof: what Save would post right now IS the rule that was opened.
  try {
    if (computeHint(state)) return null;
    if (canonicalEffect(buildCreateEffect(state)) !== canonicalEffect(effect)) return null;
  } catch {
    return null;
  }
  return state;
}

/** After the pre-filled builder is on screen: push the pre-filled values into the native
 *  controls bindrjs can't pre-select (the sensor/device <select>s, the number inputs — see
 *  syncNativeControls) and mount the time tracks the pre-filled state already calls for.
 *  `state` must be the LIVE overlay data (getOverlayData()), not the object handed to
 *  openOverlay — the overlay binds a plain clone. */
export function hydratePrefilledBuilder(state: CreateAutomationState): void {
  syncNativeControls(state);
  if (state.triggerMode === "time") mountWhenTrack(state);
  if (state.device && state.guardType === "time" && state.timeOp) mountGuardTrack(state);
}
