// Focused single-arm edit (the per-row ✎). Editable = one arm whose trigger/guard is the simple
// new-automation shape; the overlay edits only the action value + trigger predicate and saves the
// rebuilt rule in place via /update-effect.

import { getOverlayData } from "../../../components/overlay-modal/overlay-modal";
import { TimeRangeTrack, type TimeRangeTrackPointValue } from "../../../components/time-range-track/time-range-track";
import { deviceChannels } from "../../home/devices/channels";
import { Device } from "../../home/devices/devices.model";
import { Sensor } from "../../home/sensors/sensors.model";
import { ArmCondition, EditEffect, Effect, SetAction } from "../automations.model";
import { effectSentence, sensorPlace } from "./automations-list.service";
import { channelName } from "./sentence-words";
import { coerce } from "./create-automation.effect";

// Module-level (non-reactive) registry for the edit overlay's own time-track (Phase 5.3) —
// same rationale as create-automation.dom.ts's `tracks`: a TimeRangeTrack instance can't live on
// the (bindrjs-Proxied) `EditEffect` data object without its internal DOM refs getting
// recursively wrapped too.
let editTimeTrack: TimeRangeTrack | null = null;

export function mountEditTimeTrack(edit: EditEffect): void {
  const el = document.getElementById('edit-time-track-mount');
  if (!el) return;
  editTimeTrack?.destroy();
  // A stale non-"HH:MM" value (e.g. a pre-D10 "sunset" rule authored before the picker
  // existed) falls back to a plain default rather than handing the track an unparsable seed.
  const seed = /^\d{2}:\d{2}$/.test(edit.time || '') ? edit.time! : '08:00';
  editTimeTrack = new TimeRangeTrack(el, {
    mode: 'point',
    value: { at: seed },
    onChange: (trackValue) => {
      // Write through the LIVE overlay data: openOverlay binds a plain CLONE of
      // `edit`, so a write on the captured object would never reach the view
      // (and saveEdit reads the bound copy).
      const live = getOverlayData();
      if (live && live.id === edit.id) live.time = (trackValue as TimeRangeTrackPointValue).at;
    },
  });
}

/** Overlay `onClose` — every close path (Save, Cancel, backdrop, a superseding overlay). */
export function destroyEditTimeTrack(): void {
  editTimeTrack?.destroy();
  editTimeTrack = null;
}

/** True for a rule the focused edit overlay can round-trip: one arm, and either a time trigger with
 *  no guard or a sensor trigger whose sole guard restates that sensor edge. Multi-arm / conditioned
 *  rules (time-of-day, day-of-week, state guards) are authored via the unified overlay, not edited here. */
export function isSimpleEditable(effect: Effect): boolean {
  if (effect.arms.length !== 1) return false;
  const arm = effect.arms[0];
  const trigger = effect.trigger;
  if (trigger.source === 'time') return arm.when.length === 0;
  if (arm.when.length !== 1) return false;
  const condition = arm.when[0];
  return condition.kind === 'sensor' && condition.nodeId === trigger.nodeId && condition.channel === trigger.channel;
}

/** The action half of the edit sheet: the control follows the channel being set. */
function actionFields(effect: Effect, device: Device): EditEffect {
  const set = effect.arms[0].set;
  // The control follows the CHANNEL being set (its kind, range and unit), falling back to
  // the stored value's own type for a channel the device no longer reports.
  const spec = deviceChannels(device).find((channel) => channel.key === set.channel);
  const valueKind: EditEffect['valueKind'] =
    spec?.kind === 'boolean' || (!spec && typeof set.value === 'boolean') ? 'boolean' : 'number';
  // A plain on/off or single-level device needs no channel name («Cocina»); a part of a
  // device does («Aire oficina · Ventilador», «Cocina · Sonidos para dormir»).
  const plain = set.channel === 'power' || set.channel === 'value';
  const label = plain ? '' : channelName(set.channel) || spec?.label || '';
  return {
    id: effect.id!,
    device,
    channel: set.channel,
    valueKind,
    actionLabel: label ? `${device.name} · ${label}` : device.name,
    unit: device.deviceCategory === 'blinds' ? '% abierta' : spec?.unit === 'C' ? '°C' : spec?.unit ?? '',
    min: spec?.min ?? 0,
    max: spec?.max ?? 100,
    setTo: set.value,
    triggerKind: 'time',
    enabled: effect.enabled !== false,
    saving: false,
  };
}

/** The sensor trigger and its one predicate (the arm's sole condition) into the edit state. */
function loadSensorTrigger(
  edit: EditEffect, trigger: Extract<Effect['trigger'], { source: 'sensor' }>, cond: Extract<ArmCondition, { kind: 'sensor' }>, sensors: Sensor[],
): void {
  const sensor = sensors.find((sensor) => sensor.id === trigger.nodeId);
  edit.sensor = sensor;
  edit.sensorChannel = trigger.channel;
  edit.sensorName = sensor ? sensorPlace(sensor) : 'el sensor';
  if (typeof cond.value === 'boolean') {
    edit.triggerKind = 'sensorBool';
    edit.sensorState = cond.value;
  } else {
    edit.triggerKind = 'sensorValue';
    edit.op = cond.op === 'lt' ? 'lt' : 'gt';
    edit.threshold = Number(cond.value);
  }
}

/** Project a simple single-arm Effect into the focused edit overlay's working state. Returns null
 *  if the rule's target device is unknown (nothing to render the action editor against). */
export function buildEditState(effect: Effect, devices: Device[], sensors: Sensor[]): EditEffect | null {
  const arm = effect.arms[0];
  const device = devices.find((device) => device.id === arm.set.nodeId);
  if (!device) return null;
  const edit = actionFields(effect, device);

  const trigger = effect.trigger; // local const so TS keeps the discriminated narrowing below
  if (trigger.source === 'time') {
    edit.triggerKind = 'time';
    edit.time = trigger.at;
    return edit;
  }
  loadSensorTrigger(edit, trigger, arm.when[0] as Extract<ArmCondition, { kind: 'sensor' }>, sensors);
  return edit;
}

/** A number field that is empty or not a number can't be saved (it would silently store 0). */
const isNumberLike = (value: unknown): boolean => value !== '' && value !== null && value !== undefined && !isNaN(Number(value));

/** Whether the focused edit sheet holds a saveable rule (gates «Guardar cambios»). Every
 *  field is read before branching so bindrjs tracks them all (create-automation.arm.ts note). */
export function canSaveEdit(effect: EditEffect): boolean {
  const setTo = effect.setTo;
  const threshold = effect.threshold;
  const kind = effect.valueKind;
  const triggerKind = effect.triggerKind;
  if (kind === 'number' && !isNumberLike(setTo)) return false;
  if (triggerKind === 'sensorValue' && !isNumberLike(threshold)) return false;
  return true;
}

/** The rule as «Guardar cambios» would store it right now, as one plain sentence. */
export function editPreview(data: { devices: Device[]; sensors: Sensor[] }, effect: EditEffect): string {
  const reads = [effect.setTo, effect.time, effect.sensorState, effect.op, effect.threshold]; // tracked unconditionally
  if (!reads.length || !canSaveEdit(effect)) return 'Escribe el número que falta.';
  try {
    return effectSentence(data, buildEditedEffect(effect), false);
  } catch {
    return '';
  }
}

/** Inverse of buildEditState: reassemble the dynamic `trigger + arms` rule from the edited state.
 *  Mirrors the single-arm shape create-automation.effect.ts's buildCreateEffect also produces, so an
 *  edited rule is indistinguishable from a freshly authored one (only the values changed).
 *  `enabled` is carried through unchanged. */
export function buildEditedEffect(effect: EditEffect): Effect {
  const set: SetAction = { nodeId: effect.device.id, channel: effect.channel, value: coerce(effect.setTo) };

  if (effect.triggerKind === 'time') {
    return { trigger: { source: 'time', at: String(effect.time ?? '') }, arms: [{ when: [], set }], enabled: effect.enabled };
  }

  const nodeId = effect.sensor!.id;
  const channel = effect.sensorChannel || 'presence';
  const condition: ArmCondition =
    effect.triggerKind === 'sensorBool'
      ? { kind: 'sensor', nodeId, channel, op: 'eq', value: !!effect.sensorState }
      : { kind: 'sensor', nodeId, channel, op: effect.op || 'gt', value: coerce(effect.threshold) };
  return { trigger: { source: 'sensor', nodeId, channel }, arms: [{ when: [condition], set }], enabled: effect.enabled };
}
