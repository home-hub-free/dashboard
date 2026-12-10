// The automation builder's state shape: what the «Agregar rutina» sheet holds while a rule is authored.

import { Device } from "../../home/devices/devices.model";
import { Sensor } from "../../home/sensors/sensors.model";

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

  /** In-flight guard for the Save button (D5) — set by automations-list.save.ts around the POST. */
  saving?: boolean;

  /** Row id of the EXISTING rule this session is editing (the list's ✎ on a rule with
   *  several actions or a guard) — Save then replaces that rule in place via /update-effect
   *  instead of adding a new one. null = authoring a new rule. */
  editId: number | null;
  /** The edited rule's on/off state, carried through the replace unchanged. */
  editEnabled: boolean;
};
