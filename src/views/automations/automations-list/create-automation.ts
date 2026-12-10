// The automation-creation controller.
// ONE progressive-disclosure flow: When (trigger)
// -> Do (action) -> Only when (optional per-arm guard) -> staged arms -> Save. A simple
// one-arm rule never needs to touch the "staged arms" concept at all (arms.length stays 0
// and Save posts a single-arm rule directly); tapping
// "Add another action" stages the current Do/guard as arm N and clears the editor for the
// next one, growing a multi-arm rule — same
// underlying `trigger + arms` contract (D7), same builder semantics, one authoring surface.
//
// automations-list.sheets.ts opens the overlay and automations-list.save.ts does the actual
// save (POST + optimistic-close + duplicate pre-check, per Phases 1/3) — this file owns
// the overlay's field handlers and staged-arm bookkeeping. Its siblings hold the rest:
// the state shape (create-automation.model.ts), what can be picked (.targets), one action's
// fields and validity (.arm), the `CreateAutomationState -> Effect` builder (.effect), the
// hints and preview (.hints), the time tracks and native controls (.dom), and opening an
// existing rule pre-filled (.prefill).

import { showToaster } from "../../../components/popup-message/popup-message";
import { type ArmFields, canStageArm, currentArmFields, sentenceData } from "./create-automation.arm";
import { mountGuardTrack, mountWhenTrack, syncNativeControls, tracks } from "./create-automation.dom";
import { armLabel, coerce } from "./create-automation.effect";
import {
  CADow, CAGuardType, CAStagedArm, CATimeOp, CATriggerMode, CreateAutomationState,
} from "./create-automation.model";
import { applyChannel, automatableChannels } from "./create-automation.targets";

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
// Staged-arm bookkeeping (D8)
// ---------------------------------------------------------------------------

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
