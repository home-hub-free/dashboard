// Effect builder (D7: byte-identical POST contract). Single-arm vs multi-arm is decided
// purely by `arms.length` at the moment Save is pressed.

import { Sensor } from "../../home/sensors/sensors.model";
import { Arm, ArmCondition, Effect, EffectOp, SetAction, Trigger } from "../automations.model";
import { type SentenceData, actionText, guardText } from "./automations-list.service";
import { type ArmFields, currentArmFields, isGuardValid, isSetToValid } from "./create-automation.arm";
import { CAStagedArm, CreateAutomationState } from "./create-automation.model";

/** Coerce a form value (often a string) to the typed boolean | number. */
export function coerce(value: any): boolean | number {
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

export function guardConditions(pick: Pick<CAStagedArm, "guardType" | "timeOp" | "timeFrom" | "timeTo" | "dow">): ArmCondition[] {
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

/** One staged action as a short line, in the same words the rule list uses (the shared
 *  generators in automations-list.service.ts): «Poner la luz Cocina al 40% (de 06:00 a
 *  10:00)». An unguarded action says «(siempre)». Carries <strong> — rendered via innerHTML. */
export function armLabel(arm: ArmFields, data: SentenceData): string {
  const action = actionText(data, armSetAction(arm), true);
  const guards = guardConditions(arm).map((condition) => guardText(data, condition, true));
  return `${action.charAt(0).toUpperCase()}${action.slice(1)} (${guards.join(", ") || "siempre"})`;
}

/** The channel a sensor trigger listens on: the value field being checked, or presence. */
function sensorChannel(sensor: Sensor, state: CreateAutomationState): string {
  return sensor.type === "value" ? valueChannel(state.valueToCheck ?? undefined) : "presence";
}

function buildTrigger(state: CreateAutomationState): Trigger {
  return state.triggerMode === "time"
    ? { source: "time", at: String(state.time || "") }
    : { source: "sensor", nodeId: state.sensor!.id, channel: sensorChannel(state.sensor!, state) };
}

/** No arm staged: the current editor IS the rule's one arm. */
function singleArm(state: CreateAutomationState): Arm {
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
    return { when: guardConds.filter((condition) => condition.kind === "dow"), set };
  }
  // Single-arm sensor rule: fold the trigger's own predicate into the one arm's guard
  // — the rule only fires on the matching edge —
  // AHEAD of any additional time/dow guard the user configured.
  const sensor = state.sensor!;
  const channel = sensorChannel(sensor, state);
  const op: EffectOp = sensor.type === "value" ? comparisonToOp(state.comparison) : "eq";
  const value = sensor.type === "value" ? coerce(state.threshold) : coerce(state.sensorBool);
  const condition: ArmCondition = { kind: "sensor", nodeId: sensor.id, channel, op, value };
  return { when: [condition, ...guardConds], set };
}

/** Multi-arm: the staged list, plus the current editor IF it holds a complete, not-yet-
 *  staged (or being-edited) arm — Save never silently drops a filled-in action. */
function stagedArms(state: CreateAutomationState): Arm[] {
  const finalArms: ArmFields[] = [...state.arms];
  if (state.device && isSetToValid(state) && isGuardValid(state)) {
    const current = currentArmFields(state);
    if (state.editingIndex !== null) finalArms[state.editingIndex] = current;
    else finalArms.push(current);
  }
  return finalArms.map((arm) => ({ when: guardConditions(arm), set: armSetAction(arm) }));
}

export function buildCreateEffect(state: CreateAutomationState): Effect {
  const trigger = buildTrigger(state);
  const arms = state.arms.length > 0 ? stagedArms(state) : [singleArm(state)];
  return { trigger, arms, enabled: true };
}
