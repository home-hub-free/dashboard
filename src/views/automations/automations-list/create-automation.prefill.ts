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

import { Device } from "../../home/devices/devices.model";
import { Sensor } from "../../home/sensors/sensors.model";
import { Arm, ArmCondition, Effect, Trigger } from "../automations.model";
import { canonicalEffect } from "../effect-canonical";
import { type ArmFields, sentenceData } from "./create-automation.arm";
import { mountGuardTrack, mountWhenTrack, syncNativeControls } from "./create-automation.dom";
import { armLabel, buildCreateEffect } from "./create-automation.effect";
import { computeHint } from "./create-automation.hints";
import { CAStagedArm, CreateAutomationState } from "./create-automation.model";
import { applyChannel, automatableChannels, emptyCreateAutomationState } from "./create-automation.targets";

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

type SensorTrigger = Extract<Trigger, { source: "sensor" }>;
type SensorEdge = Extract<ArmCondition, { kind: "sensor" }>;

/** The rule's trigger into the «Cuando» step — false when its hour is not a clock time or
 *  its sensor is gone. */
function loadTrigger(state: CreateAutomationState, trigger: Trigger, sensors: Sensor[]): boolean {
  if (trigger.source === "time") {
    if (!HHMM.test(trigger.at)) return false;
    state.triggerMode = "time";
    state.time = trigger.at;
    return true;
  }
  const sensor = sensors.find((sensor) => sensor.id === trigger.nodeId);
  if (!sensor) return false;
  state.triggerMode = "sensor";
  state.sensor = sensor;
  return true;
}

/** The trigger's own sensor edge into the predicate fields — false when a presence sensor's
 *  edge is not on/off. */
function loadEdge(state: CreateAutomationState, trigger: SensorTrigger, edge: SensorEdge): boolean {
  if (state.sensor!.type === "boolean") {
    if (typeof edge.value !== "boolean") return false;
    state.sensorBool = edge.value;
    return true;
  }
  state.valueToCheck = trigger.channel === "temperature" ? "temp" : trigger.channel === "humidity" ? "humidity" : null;
  state.comparison = edge.op === "lt" ? "lower-than" : "higher-than";
  state.threshold = String(edge.value);
  return true;
}

/** One action's fields into the «Hacer» / «Solo si» editor. */
function loadEditor(state: CreateAutomationState, fields: ArmFields): void {
  state.device = fields.device;
  state.channelOptions = automatableChannels(fields.device);
  applyChannel(state, fields.valueToSet);
  state.setTo = fields.setTo;
  state.guardType = fields.guardType;
  state.timeOp = fields.timeOp ?? null;
  if (fields.timeFrom) state.timeFrom = fields.timeFrom;
  if (fields.timeTo) state.timeTo = fields.timeTo;
  state.dow = fields.dow ?? null;
}

/** A single action whose conditions restate the trigger's own sensor edge, plus at most one
 *  guard, straight into the editor — false when it does not have that shape. */
function loadSingleArm(state: CreateAutomationState, arm: Arm, trigger: SensorTrigger): boolean {
  const isEdge = (condition: ArmCondition): condition is SensorEdge =>
    condition.kind === "sensor" && condition.nodeId === trigger.nodeId && condition.channel === trigger.channel;
  const edge = arm.when.find(isEdge);
  const fields = edge ? armFieldsFrom(arm, arm.when.filter((condition) => condition !== edge), state) : null;
  if (!edge || !fields) return false;
  if (!loadEdge(state, trigger, edge)) return false;
  loadEditor(state, fields);
  return true;
}

/** The rule's actions into the «Acciones» list, or its one action into the editor — false
 *  when neither shape holds them. */
function loadArms(state: CreateAutomationState, effect: Effect): boolean {
  const trigger = effect.trigger;
  const data = sentenceData(state);
  const staged = effect.arms.map((arm) => armFieldsFrom(arm, arm.when, state));
  if (staged.every((arm): arm is ArmFields => !!arm)) {
    state.arms = (staged as ArmFields[]).map((arm) => ({ ...arm, label: armLabel(arm, data) }));
    return true;
  }
  if (effect.arms.length === 1 && trigger.source === "sensor" && state.sensor) {
    return loadSingleArm(state, effect.arms[0], trigger);
  }
  return false;
}

/** The proof: what Save would post right now IS the rule that was opened. */
function savesBack(state: CreateAutomationState, effect: Effect): boolean {
  try {
    if (computeHint(state)) return false;
    return canonicalEffect(buildCreateEffect(state)) === canonicalEffect(effect);
  } catch {
    return false;
  }
}

/** Project a stored rule into pre-filled builder state, or null when the builder cannot
 *  reproduce it exactly (see the file header). Two shapes:
 *   - every action goes into the «Acciones» list with the editor left empty (any rule
 *     whose trigger carries no predicate of its own — the several-actions case);
 *   - a single action whose conditions restate the trigger's own sensor edge («cuando hay
 *     alguien…») plus at most one guard is loaded straight into the editor. */
export function stateFromEffect(effect: Effect, devices: Device[], sensors: Sensor[]): CreateAutomationState | null {
  if (effect.id == null || !Array.isArray(effect.arms) || !effect.arms.length) return null;
  const state = emptyCreateAutomationState(devices, sensors);
  state.editId = effect.id;
  state.editEnabled = effect.enabled !== false;
  if (!loadTrigger(state, effect.trigger, sensors)) return null;
  if (!loadArms(state, effect)) return null;
  return savesBack(state, effect) ? state : null;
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
