// One action of the rule being authored (the editor's current Do + guard): its fields and
// whether they are complete.

import { SentenceData } from "./automations-list.service";
import { CAStagedArm, CreateAutomationState } from "./create-automation.model";

// NOTE on the pattern below and in create-automation.hints.ts: every one of these
// functions is called FROM a template expression (`:if`/`:class`/`${}`), never assigned to
// a stored field — bindrjs auto-tracks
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

export function isSetToValid(state: Pick<CreateAutomationState, "device" | "valueToSet" | "setTo" | "channelKind">): boolean {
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

export function isGuardValid(state: Pick<CreateAutomationState, "guardType" | "timeOp" | "dow">): boolean {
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
  const setToOk = isSetToValid(state); // unconditional — see the note above
  const guardOk = isGuardValid(state);
  return !!device && setToOk && guardOk;
}

export type ArmFields = Pick<
  CAStagedArm,
  "device" | "valueToSet" | "channelKind" | "channelLabel" | "setTo" | "guardType" | "timeOp" | "timeFrom" | "timeTo" | "dow"
>;

export function currentArmFields(state: CreateAutomationState): ArmFields {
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

/** The devices + sensors this session knows, for the sentence generators (they need both to
 *  tell «la luz Cocina» from the sensor/room «Cocina»). */
export function sentenceData(state: Pick<CreateAutomationState, "allTargets" | "sensorOptions">): SentenceData {
  return {
    devices: state.allTargets.map((option) => option.device),
    sensors: state.sensorOptions.map((option) => option.sensor),
  };
}
