import { Device } from "../home/devices/devices.model";
import { Sensor } from "../home/sensors/sensors.model";

export type AutoEffect = {
  set: {
    id: string;
    // For multi value devices
    valueToSet?: string;
    value: any;
  };
  when: {
    id: string;
    type: string;
    is: any;
  };
  sentence?: string
};

// Normalized effect contract (mirrors server src/db/effects-normalize.ts).
// As of Stage 4b this is the stored shape end-to-end: served by
// GET /get-effects-normalized and posted as-is by the write path
// (buildNormalizedEffect → /set-effect).
export type EffectOp = "eq" | "gt" | "lt";

export type Condition =
  | { source: "sensor"; nodeId: string; channel: string; op: EffectOp; value: boolean | number }
  | { source: "time"; at: string };

export type NormalizedEffect = {
  when: Condition;
  set: { nodeId: string; channel: string; value: boolean | number };
  enabled: boolean;
  sentence?: string;
};

// Dynamic effect contract (mirrors server src/automation/effect.model.ts). As of
// EFFECTS_DYNAMIC Stage 4b this is the shape the dashboard reads (GET /get-effects-dynamic)
// and posts (POST /set-effect): one master trigger + an ordered list of arms (first arm whose
// conditions all hold wins). Single-arm rules are today's flat case; multi-arm rules (e.g.
// authored by the agent/Discovery) were invisible while the dashboard spoke the flat shape.
export type SetAction = { nodeId: string; channel: string; value: boolean | number };

export type Trigger =
  | { source: "sensor"; nodeId: string; channel: string }
  | { source: "time"; at: string };

export type ArmCondition =
  | { kind: "time"; op: "before" | "after" | "between"; from: string; to?: string }
  | { kind: "dow"; days: number[] }
  | { kind: "sensor"; nodeId: string; channel: string; op: EffectOp; value: boolean | number }
  | { kind: "state"; nodeId: string; channel: string; op: EffectOp; value: boolean | number };

export type Arm = { when: ArmCondition[]; set: SetAction };

export type Effect = {
  // Stable row id — present when loaded from /get-effects-summaries (the management
  // view), enabling per-rule disable/delete. Absent on the id-less runtime view.
  id?: number;
  trigger: Trigger;
  arms: Arm[];
  enabled: boolean;
  sentence?: string;
  // Temporary (one-shot) rules made by voice carry these; the dashboard never edits them.
  once?: boolean;
  expiresAt?: string | null;
  // Display-time flag set by the list (parseEffects): gates the per-row ✎. True when the
  // rule can be edited WITHOUT changing anything the editor doesn't show — a simple
  // single-arm rule (the focused edit sheet), or a rule the builder can reproduce exactly
  // (several actions, an action with a time/day condition: create-automation.ts
  // `stateFromEffect`). Anything else only gets toggle + delete.
  editable?: boolean;
};

// ── Focused single-arm edit (the per-row ✎ on a simple rule) ────────────────────────────
// A simple rule reopens a *focused* surface rather than the cascading builder: the rule's
// device + sensor identity are fixed (changing those = a different rule, made via
// «Agregar rutina»); only the action value and the trigger predicate are editable. This
// sidesteps the bindrjs `:selected` limitation (DESIGN.md §7) — the editable controls are
// number inputs + segmented buttons, never a pre-selected <select>. Built from a simple
// single-arm Effect and saved back via /update-effect (id preserved).
export type EditEffect = {
  id: number;
  device: Device;                 // fixed target (shown, not re-picked)
  channel: string;                // set channel (power | brightness | position | fan | water | noise…)
  /** Which control edits the value — from the CHANNEL being set, never the device category
   *  (a cooler's desired temperature is a number; a bocina's sleep sounds are on/off). */
  valueKind: 'boolean' | 'number';
  /** What the control sets, said out: «Cocina · Brillo», «Aire oficina · Ventilador». */
  actionLabel: string;
  unit: string;                   // shown beside a number («%», «°C», «% abierta»)
  min: number;
  max: number;
  setTo: boolean | number | string; // editable action value (a string while being typed)
  triggerKind: 'time' | 'sensorBool' | 'sensorValue';
  time?: string;                  // time trigger: 'HH:MM' | 'sunrise' | 'sunset'
  sensor?: Sensor;                // fixed sensor (sensor triggers)
  sensorChannel?: string;         // presence | temperature | humidity (fixed)
  sensorName?: string;            // cached for the label («la cocina»)
  sensorState?: boolean;          // boolean sensor: editable «Hay alguien / No hay nadie»
  op?: 'gt' | 'lt';               // value sensor: editable comparison
  threshold?: number | string;    // value sensor: editable trigger value
  enabled: boolean;               // preserved across the edit
  saving?: boolean;               // in-flight guard for Save
};
