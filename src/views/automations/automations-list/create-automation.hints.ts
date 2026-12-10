// What the builder tells the person while they fill it in: the inline hint that keeps Save
// disabled, whether the review section shows yet, and the one-line preview of the rule.

import { effectSentence } from "./automations-list.service";
import { isGuardValid, isSetToValid, sentenceData } from "./create-automation.arm";
import { buildCreateEffect } from "./create-automation.effect";
import { CAGuardType, CreateAutomationState } from "./create-automation.model";

function guardHint(guardType: CAGuardType): string {
  if (guardType === "time") return "Elige antes de, después de o entre en «Solo si», o regrésalo a Siempre.";
  if (guardType === "dow") return "Elige entre semana o fin de semana en «Solo si», o regrésalo a Siempre.";
  return "";
}

type HintFields = Pick<
  CreateAutomationState,
  "triggerMode" | "time" | "sensor" | "sensorBool" | "valueToCheck" | "threshold" | "device" | "guardType"
> & { armsLength: number; setToOk: boolean; guardOk: boolean };

/** Every field a hint could depend on, read unconditionally — see the note in
 *  create-automation.arm.ts. */
function hintFields(state: CreateAutomationState): HintFields {
  return {
    triggerMode: state.triggerMode,
    time: state.time,
    sensor: state.sensor,
    sensorBool: state.sensorBool,
    valueToCheck: state.valueToCheck,
    threshold: state.threshold,
    armsLength: state.arms.length,
    device: state.device,
    guardType: state.guardType,
    setToOk: isSetToValid(state),
    guardOk: isGuardValid(state),
  };
}

/** What the «Cuando» step still lacks. */
function triggerHint(fields: HintFields): string {
  if (!fields.triggerMode) return "Elige con qué se activa esta rutina.";
  if (fields.triggerMode === "time") return fields.time ? "" : "Elige una hora.";
  if (!fields.sensor) return "Elige un sensor.";
  // The sensor's own predicate only matters while the rule is (or might become) a single
  // arm — once "Add another action" has staged anything, the rule branches by guard alone
  // (matches the multi-arm contract: bare trigger, no per-arm sensor-value condition).
  if (fields.armsLength > 0) return "";
  if (fields.sensor.type === "boolean") {
    return fields.sensorBool === null ? "Elige si es cuando hay alguien o cuando no hay nadie." : "";
  }
  if (!fields.valueToCheck) return "Elige qué revisar: temperatura o humedad.";
  if (fields.threshold === "" || isNaN(Number(fields.threshold))) return "Escribe el número con el que se compara.";
  return "";
}

/** What the «Hacer» / «Solo si» editor still lacks. */
function actionHint(fields: HintFields): string {
  const doStarted = !!fields.device;
  if (fields.armsLength === 0) {
    // No arm staged yet — the current editor IS the (only) arm; it must be complete.
    if (!doStarted) return "Elige un dispositivo.";
    if (!fields.setToOk) return "Elige qué debe hacer.";
    if (!fields.guardOk) return guardHint(fields.guardType);
    return "";
  }
  // One or more arms already staged — Save can fire on those alone. The current editor is
  // optional, but a PARTIALLY filled one can't be silently dropped on the floor.
  if (doStarted) {
    if (!fields.setToOk) return "Termina esta acción o toca Cancelar para dejarla fuera.";
    if (!fields.guardOk) return guardHint(fields.guardType);
  }
  return "";
}

/** '' = ready to save. Non-empty = the inline hint to show, with Save disabled (5.2: inline
 *  hints, not toasts, for incomplete/invalid state). */
export function computeHint(state: CreateAutomationState): string {
  const fields = hintFields(state);
  return triggerHint(fields) || actionHint(fields);
}
/** Whether the «Revisar y guardar» section (preview + Save) is shown yet. The builder is
 *  progressive: until the rule has a trigger AND an action there is nothing to review, so
 *  the sheet shows only the quiet "what's next" hint and no Save button at all. A trigger
 *  exists once its kind is chosen (and, for a sensor, the sensor itself); an action exists
 *  once a device is picked or at least one action is already in the list. From then on the
 *  section stays put — Save is merely disabled, with the hint, while a detail is missing. */
export function reviewReady(state: CreateAutomationState): boolean {
  // Unconditional reads — see the note in create-automation.arm.ts.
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
 *  same way as the dependency-tracking and native-control bugs: a screenshot showed this exact line frozen at "1 action
 *  staged" after a second arm was staged (the live `.ca-arm-row` list — driven by `:foreach`,
 *  which IS wired through `computeAndRebind` — correctly showed 2). `${}` interpolation is the
 *  one binding type here proven to update live; giving up the bold device name is the price
 *  of using it instead of `:innerHTML`. */
export function computePreview(state: CreateAutomationState): string {
  // Unconditional reads — see the note in create-automation.arm.ts. The sentence is built from the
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
