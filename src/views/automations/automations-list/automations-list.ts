import { Component } from "../../../core/component";
import { plainData } from "../../../core/plain-data";
import { store } from "../../../store/store";
import template from './automations-list.html?raw';
import { DuplicateEffectError, deleteEffect, saveEffect, setEffectEnabled, updateEffect } from "../../../utils/server/effects";
import { getEndPointData } from "../../../utils/server/base";
import { getGlobalPosition } from "../../../utils/utils.service";
import { closeOverlay, getOverlayData, openOverlay } from "../../../components/overlay-modal/overlay-modal";
import { TimeRangeTrack, type TimeRangeTrackPointValue } from "../../../components/time-range-track/time-range-track";
import CreateAutomationOverlay from "../overlay-views/create-automation-overlay.html?raw";
import EditAutomationOverlay from "../overlay-views/edit-automation-overlay.html?raw";
import { showToaster } from "../../../components/popup-message/popup-message";
import { EffectActions } from "../../../store/actions";
import { ArmCondition, EditEffect, Effect, SetAction } from "../automations.model";
import { findDuplicateEffect } from "../effect-canonical";
import {
  CreateAutomationState, buildCreateEffect, cancelArmEdit, canStageArm, computeHint, computePreview,
  destroyCreateAutomationTracks, editArm, emptyCreateAutomationState, removeArm, setBool, setChannel,
  setComparison, setDevice, setDow, setGuardType, setSensor, setSensorBool, setTimeOp, setTriggerMode,
  setValueToCheck, stageArm, filterTargets, reviewReady, stateFromEffect, hydratePrefilledBuilder,
} from "./create-automation";
import { AutomationsListTabService, AutomationsListTabServiceClass, channelName, effectSentence, sensorPlace } from "./automations-list.service";
import { deviceChannels } from "../../home/devices/channels";
import { Device } from "../../home/devices/devices.model";
import { Sensor } from "../../home/sensors/sensors.model";
import { AutomationsListTabState, EffectsGroup } from "./automations-list.model";

/** Both rutina sheets (builder + focused edit) are tall forms: give them the same near-full
 *  height the agenda/device sheets use, so Save isn't cut off below the fold on a laptop. */
const SHEET_PADDING = { x: 10, y: 60 };

/** Group heading for rules whose target device has no room (COPY.md glossary). */
const NO_ROOM = 'Sin cuarto';

class AutomationsListClass extends Component<AutomationsListTabState> {
  automationsListTabService: AutomationsListTabServiceClass;
  private unsubscribeEffects?: () => void;
  /** Plain WORKING COPIES of the store's effects, kept OFF the bind. Binding the
   * store array directly proxified the store's canonical objects in place and
   * re-wrapped the previous mount's proxies on every remount (audit D14); the
   * sentence/editable decoration below now happens on plain objects (zero change
   * pipelines) and only the derived `groups` tree is ever bound. */
  private effects: Effect[] = [];
  /** Rule-list search (matches the sentence text, the target device, or its room). */
  private filterText = "";

  constructor(automationsListTabService: AutomationsListTabServiceClass) {
    super();
    this.automationsListTabService = automationsListTabService;
  }

  mount() {
    this.createBind({
      id: 'automations-list',
      template,
      bind: {
        groups: [],
        pendingDeleteId: null,
        total: 0,
        onFilter: (event: Event) => {
          this.filterText = (event.target as HTMLInputElement).value || "";
          this.groupEffects();
        },
        toggleEffect: this.toggleEffect.bind(this),
        editEffect: this.editEffect.bind(this),
        requestDelete: this.requestDelete.bind(this),
        cancelDelete: this.cancelDelete.bind(this),
        confirmDelete: this.confirmDelete.bind(this),
      },
    });

    this.unsubscribeEffects = store.subscribe('effects', (effects) => {
      this.effects = plainData(effects);
      this.parseEffects();
    });

    this.effects = plainData(store.get('effects'));
    this.parseEffects();
  }

  unmount() {
    this.unsubscribeEffects?.();
    super.unmount();
  }

  private parseEffects() {
    const devices: Device[] = store.get('devices') || [];
    const sensors: Sensor[] = store.get('sensors') || [];
    this.effects.forEach((effect: Effect) => {
      effect.sentence = this.automationsListTabService.parseEffectSentense({ devices, sensors }, effect);
      // Gate the per-row ✎ on "can be edited without changing anything the editor doesn't
      // show": a simple single-arm rule (focused edit sheet), or one the builder reproduces
      // exactly — several actions, an action with a time/day condition (stateFromEffect
      // proves the round-trip). A temporary one-shot rule is never edited here.
      effect.editable = canEdit(effect, devices, sensors);
    });
    this.groupEffects();
  }

  private groupEffects() {
    // Group by the primary target's ROOM (the first arm's set node). Per-device
    // cards stopped scaling — a 90-device fleet meant 90 cards; rooms match the Home
    // board's mental model and each row's sentence already names the device.
    const devices: Device[] = store.get('devices') || [];
    const zoneOrder: string[] = store.get('zones') || [];
    const needle = this.filterText.trim().toLowerCase();
    const groups: { [key: string]: EffectsGroup } = {};
    this.effects.forEach((effect: Effect) => {
      const targetId = effect.arms[0]?.set.nodeId ?? 'unknown';
      const device = devices.find((device: Device) => device.id === targetId);
      const zone = (device?.zone || '').trim() || NO_ROOM;
      if (needle) {
        const plain = (effect.sentence || '').replace(/<[^>]+>/g, '').toLowerCase();
        if (!plain.includes(needle) && !zone.toLowerCase().includes(needle) && !(device?.name || '').toLowerCase().includes(needle)) return;
      }
      if (!groups[zone]) groups[zone] = { effects: [], name: zone ? zone.charAt(0).toUpperCase() + zone.slice(1) : zone, icon: 'iconoir-home-simple-door' };
      groups[zone].effects.push(effect);
    });
    const order = (zone: string) => {
      const index = zoneOrder.indexOf(zone);
      return zone === NO_ROOM ? 1e9 : index === -1 ? 1e6 : index;
    };
    this.bind.total = this.effects.length;
    this.bind.groups = Object.keys(groups).sort((first, second) => order(first) - order(second) || first.localeCompare(second)).map((zone) => groups[zone]);
  }

  // ── Manage existing rules (EFFECTS_DYNAMIC: /set-effect-enabled, /delete-effect) ─────
  // Each rule carries its stable row `id` (get-effects-dynamic → summaries), so a row can
  // be disabled (reversible) or deleted by id, then the list re-pulls the canonical view.

  private reloadEffects() {
    return getEndPointData('get-effects-dynamic').then((effects: Effect[]) => {
      EffectActions.load(effects || []);
    });
  }

  /** Reversibly flip a rule on/off. The toggle itself is confirmed as soon as it succeeds;
   *  a failed background refresh only warns (it must not read as "the toggle failed"). */
  private toggleEffect(effect: Effect) {
    if (effect.id == null) return; // a just-created rule with no id yet — a resync will fix it
    const next = effect.enabled === false; // currently off → turn on, and vice-versa
    setEffectEnabled(effect.id, next)
      .then(() => {
        showToaster({ from: 'bottom', message: next ? 'Rutina activada' : 'Rutina desactivada', timer: 1600 });
        return this.reloadEffects().catch((err) => {
          showToaster({ from: 'bottom', message: 'Se actualizó, pero la lista no se refrescó. Recarga la página.', timer: 3000 });
          console.warn('automations-list: post-toggle refresh failed', err);
        });
      })
      .catch((err) => {
        showToaster({ from: 'bottom', message: 'No se pudo actualizar la rutina', timer: 2500 });
        console.warn('automations-list: toggle failed', err);
      });
  }

  /** First tap on the trash — arm an inline "Delete?" confirm (avoids one-tap data loss). */
  private requestDelete(effect: Effect) {
    this.bind.pendingDeleteId = effect.id ?? null;
  }

  private cancelDelete() {
    this.bind.pendingDeleteId = null;
  }

  /** Second tap — actually remove the rule. Same split as toggleEffect: the delete is
   *  confirmed once it succeeds; a refresh hiccup afterward only warns. */
  private confirmDelete(effect: Effect) {
    this.bind.pendingDeleteId = null;
    if (effect.id == null) return;
    deleteEffect(effect.id)
      .then(() => {
        showToaster({ from: 'bottom', message: 'Rutina eliminada', timer: 1800 });
        return this.reloadEffects().catch((err) => {
          showToaster({ from: 'bottom', message: 'Se eliminó, pero la lista no se refrescó. Recarga la página.', timer: 3000 });
          console.warn('automations-list: post-delete refresh failed', err);
        });
      })
      .catch((err) => {
        showToaster({ from: 'bottom', message: 'No se pudo eliminar la rutina', timer: 2500 });
        console.warn('automations-list: delete failed', err);
      });
  }

  // ── Edit a rule (the per-row ✎) ─────────────────────────────────────────────────────
  // A SIMPLE single-arm rule opens a FOCUSED sheet (not the cascading builder): device +
  // sensor identity are fixed, only the action value + trigger predicate are editable.
  // Any other editable rule (several actions, or an action with a time/day condition)
  // opens the BUILDER pre-filled with its trigger and every action. Both save in place via
  // /update-effect — the rule keeps its id + list position; nothing is ever added.

  // `event` first so the loop var `effect` ends the template call — a loop var followed by a
  // comma silently fails to substitute in bindrjs (DESIGN.md §7).
  private editEffect(event: MouseEvent, effect: Effect) {
    if (effect.id == null || !effect.editable) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    const devices: Device[] = store.get('devices') || [];
    const sensors: Sensor[] = store.get('sensors') || [];
    const rect = getGlobalPosition(event.target as HTMLElement);

    if (!isSimpleEditable(effect)) {
      const state = stateFromEffect(effect, devices, sensors);
      if (!state) {
        showToaster({ from: 'bottom', message: 'Esta rutina no se puede editar', timer: 2000 });
        return;
      }
      this.openBuilder(state, rect);
      // The pre-filled <select>s/number inputs and the time tracks are native/imperative
      // DOM bindrjs can't pre-set — fill them once the sheet's markup is really there.
      whenOverlayReady('#create-automation', (live) => live?.editId === effect.id, hydratePrefilledBuilder);
      return;
    }

    const edit = buildEditState(effect, devices, sensors);
    if (!edit) {
      showToaster({ from: 'bottom', message: 'Esta rutina no se puede editar', timer: 2000 });
      return;
    }
    const data = { devices, sensors };
    openOverlay({
      template: EditAutomationOverlay,
      data: edit,
      actions: {
        setActionBool: (value: boolean, effect: EditEffect) => { effect.setTo = value; },
        setSensorState: (value: boolean, effect: EditEffect) => { effect.sensorState = value; },
        setOp: (value: 'gt' | 'lt', effect: EditEffect) => { effect.op = value; },
        canSave: (effect: EditEffect) => canSaveEdit(effect),
        preview: (effect: EditEffect) => editPreview(data, effect),
        saveEdit: (effect: EditEffect) => this.saveEditedEffect(effect),
        cancelEdit: () => closeOverlay(),
      },
      onClose: () => destroyEditTimeTrack(),
      startRect: rect,
      padding: SHEET_PADDING,
    });
    // Trigger identity (time vs sensor) is fixed for the life of this overlay (only the
    // predicate/value is editable), so this is the only mount this session ever needs —
    // no re-mount path like the create-flow's.
    if (edit.triggerKind === 'time') {
      whenOverlayReady('#edit-time-track-mount', (live) => live?.id === edit.id, () => mountEditTimeTrack(edit));
    }
  }

  private saveEditedEffect(effect: EditEffect) {
    if (effect.saving || !canSaveEdit(effect)) return;
    effect.saving = true;
    // Optimistic close (D5): the update POST resolving IS the save — close + confirm right
    // away rather than gating on a second round-trip that has nothing to do with whether the
    // edit itself succeeded.
    this.replaceEffect(effect.id, buildEditedEffect(effect), () => { effect.saving = false; });
  }

  /** Replace rule `id` in place (hub /update-effect: same row id, same list position, arms
   *  rebuilt) and re-pull the list. The hub answers `{ ok: false }` — NOT an HTTP error the
   *  fetch helper would throw on — for an unknown id or a duplicate of another rule, so the
   *  body is read here: only a real replace closes the sheet and says «Rutina actualizada». */
  private replaceEffect(id: number, effect: Effect, onFail: () => void) {
    updateEffect(id, effect)
      .then((res: any) => {
        if (res?.duplicate) {
          onFail();
          showToaster({ from: 'bottom', message: 'Esa rutina ya existe', timer: 2500 });
          return;
        }
        if (res?.ok === false) throw new Error(res?.error || 'update-effect refused');
        closeOverlay();
        showToaster({ from: 'bottom', message: 'Rutina actualizada', timer: 2000 });
        return this.reloadEffects().catch((err) => {
          showToaster({ from: 'bottom', message: 'Se actualizó, pero la lista no se refrescó. Recarga la página.', timer: 3000 });
          console.warn('automations-list: post-edit refresh failed', err);
        });
      })
      .catch((err) => {
        onFail();
        showToaster({ from: 'bottom', message: 'No se pudo actualizar la rutina', timer: 2500 });
        console.warn('automations-list: edit failed', err);
      });
  }

  // ── Creation flow ──────────────────────
  // ONE progressive-disclosure overlay — see create-automation.ts for the field handlers + `trigger + arms` builder.
  // This class keeps ownership of open/close + the actual save (POST + optimistic-close +
  // duplicate pre-check), exactly like the two flows it replaces did.

  // Public: the single "Add automation" CTA lives in the parent view header (so it sits above
  // the rule list, not buried under it) and delegates here.
  openCreateAutomation(event: MouseEvent) {
    const rect = getGlobalPosition(event.target as HTMLElement);
    this.openBuilder(emptyCreateAutomationState(store.get('devices') || [], store.get('sensors') || []), rect);
    event.stopImmediatePropagation();
    event.preventDefault();
  }

  /** The builder sheet — empty for «Agregar rutina», pre-filled (`state.editId` set) for
   *  the ✎ on a rule with several actions. */
  private openBuilder(state: CreateAutomationState, rect: ReturnType<typeof getGlobalPosition>) {
    openOverlay({
      template: CreateAutomationOverlay,
      data: state,
      actions: {
        setTriggerMode, setSensor, setSensorBool, setValueToCheck, setComparison,
        setDevice, setBool, setChannel, setGuardType, setTimeOp, setDow, filterTargets,
        stageArm, editArm, removeArm, cancelArmEdit, canStageArm, computeHint, computePreview, reviewReady,
        save: (createAutomation: CreateAutomationState) => this.saveCreateEffect(createAutomation),
      },
      onClose: () => destroyCreateAutomationTracks(),
      startRect: rect,
      padding: SHEET_PADDING,
    });
  }

  private saveCreateEffect(state: CreateAutomationState) {
    if (state.saving) return; // in-flight guard (D5) — a double-tap can't fire a second create
    const built = buildCreateEffect(state);
    const editId = state.editId;
    if (editId != null) built.enabled = state.editEnabled; // editing never flips a rule on/off
    // Client pre-check (D2/3.2): catch the common case (re-tapping Save, or authoring a rule
    // that already exists) instantly, with zero round-trip — the server 409 below stays as the
    // belt for state the client's local store hasn't caught up with yet.
    // (When editing, the rule being replaced is not a duplicate of itself.)
    const others: Effect[] = (store.get('effects') || []).filter((effect: Effect) => editId == null || effect.id !== editId);
    if (findDuplicateEffect(built, others)) {
      showToaster({ from: 'bottom', message: 'Esa rutina ya existe', timer: 2500 });
      return; // no POST; the modal stays open, `saving` was never set
    }
    state.saving = true;
    if (editId != null) {
      // Editing an existing rule: REPLACE it by id — never a second rule next to the old one.
      this.replaceEffect(editId, built, () => { state.saving = false; });
      return;
    }
    // Optimistic close (D5): the POST resolving IS the save — close + confirm immediately,
    // then re-pull the dynamic server view in the background so the list reflects the
    // canonical, server-assigned form. A refresh failure there only warns; it must never
    // re-open the modal or read as the save having failed.
    saveEffect(built)
      .then(() => {
        closeOverlay();
        showToaster({ from: 'bottom', message: 'Rutina guardada', timer: 2000 });
        return this.reloadEffects().catch((err) => {
          showToaster({ from: 'bottom', message: 'Se guardó, pero la lista no se refrescó. Recarga la página.', timer: 3000 });
          console.warn('automations-list: post-save refresh failed', err);
        });
      })
      .catch((err) => {
        state.saving = false;
        if (err instanceof DuplicateEffectError) {
          // Belt case: the client pre-check above missed it (stale local `effects`) but the
          // server's own D2 guard still caught it — same message, modal stays open either way.
          showToaster({ from: 'bottom', message: 'Esa rutina ya existe', timer: 2500 });
        } else {
          showToaster({ from: 'bottom', message: 'No se pudo guardar la rutina', timer: 2500 });
        }
        console.warn('automations-list: saveCreateEffect failed', err);
      });
  }
}
export const AutomationsList = new AutomationsListClass(AutomationsListTabService);

// ---------------------------------------------------------------------------
// Focused single-arm edit (the per-row ✎). Editable = one arm whose trigger/guard is the simple
// new-automation shape; the overlay edits only the action value + trigger predicate and saves the
// rebuilt rule in place via /update-effect.
// ---------------------------------------------------------------------------

// Module-level (non-reactive) registry for the edit overlay's own time-track (Phase 5.3) —
// same rationale as create-automation.ts's `tracks`: a TimeRangeTrack instance can't live on
// the (bindrjs-Proxied) `EditEffect` data object without its internal DOM refs getting
// recursively wrapped too.
let editTimeTrack: TimeRangeTrack | null = null;

function mountEditTimeTrack(edit: EditEffect): void {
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
function destroyEditTimeTrack(): void {
  editTimeTrack?.destroy();
  editTimeTrack = null;
}

/** Coerce a form value (often a string) to the typed boolean | number. Still needed here for
 *  the focused-edit builder below (buildEditedEffect); the create-flow's own copy lives in
 *  create-automation.ts — see that file's header for why the two aren't shared. */
function coerce(value: any): boolean | number {
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  const number = Number(value);
  return isNaN(number) ? (value as any) : number;
}

/** Whether a rule gets the ✎ at all (see Effect.editable). */
function canEdit(effect: Effect, devices: Device[], sensors: Sensor[]): boolean {
  if (effect.id == null || effect.once) return false;
  if (isSimpleEditable(effect)) return true;
  return stateFromEffect(effect, devices, sensors) !== null;
}

/** Run `fn` on the LIVE overlay data once the sheet's own markup exists and it is the
 *  session we opened. openOverlay normally paints within the same tick, but when another
 *  sheet is still closing it defers the open until that teardown ends (~300ms) — so this
 *  waits on the DOM instead of guessing a delay. Gives up quietly after ~1.5s. */
function whenOverlayReady(selector: string, isOurs: (live: any) => boolean, fn: (live: any) => void, tries = 90): void {
  setTimeout(() => {
    const live = getOverlayData();
    if (document.querySelector(selector) && isOurs(live)) fn(live);
    else if (tries > 0) whenOverlayReady(selector, isOurs, fn, tries - 1);
  }, tries === 90 ? 0 : 16);
}

/** True for a rule the focused edit overlay can round-trip: one arm, and either a time trigger with
 *  no guard or a sensor trigger whose sole guard restates that sensor edge. Multi-arm / conditioned
 *  rules (time-of-day, day-of-week, state guards) are authored via the unified overlay, not edited here. */
function isSimpleEditable(effect: Effect): boolean {
  if (effect.arms.length !== 1) return false;
  const arm = effect.arms[0];
  const trigger = effect.trigger;
  if (trigger.source === 'time') return arm.when.length === 0;
  if (arm.when.length !== 1) return false;
  const condition = arm.when[0];
  return condition.kind === 'sensor' && condition.nodeId === trigger.nodeId && condition.channel === trigger.channel;
}

/** Project a simple single-arm Effect into the focused edit overlay's working state. Returns null
 *  if the rule's target device is unknown (nothing to render the action editor against). */
function buildEditState(effect: Effect, devices: Device[], sensors: Sensor[]): EditEffect | null {
  const arm = effect.arms[0];
  const set = arm.set;
  const device = devices.find((device) => device.id === set.nodeId);
  if (!device) return null;

  // The control follows the CHANNEL being set (its kind, range and unit), falling back to
  // the stored value's own type for a channel the device no longer reports.
  const spec = deviceChannels(device).find((channel) => channel.key === set.channel);
  const valueKind: EditEffect['valueKind'] =
    spec?.kind === 'boolean' || (!spec && typeof set.value === 'boolean') ? 'boolean' : 'number';
  // A plain on/off or single-level device needs no channel name («Cocina»); a part of a
  // device does («Aire oficina · Ventilador», «Cocina · Sonidos para dormir»).
  const plain = set.channel === 'power' || set.channel === 'value';
  const label = plain ? '' : channelName(set.channel) || spec?.label || '';
  const base: EditEffect = {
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

  const trigger = effect.trigger; // local const so TS keeps the discriminated narrowing below
  if (trigger.source === 'time') {
    base.triggerKind = 'time';
    base.time = trigger.at;
    return base;
  }

  const sensor = sensors.find((sensor) => sensor.id === trigger.nodeId);
  const cond = arm.when[0] as Extract<ArmCondition, { kind: 'sensor' }>;
  base.sensor = sensor;
  base.sensorChannel = trigger.channel;
  base.sensorName = sensor ? sensorPlace(sensor) : 'el sensor';
  if (typeof cond.value === 'boolean') {
    base.triggerKind = 'sensorBool';
    base.sensorState = cond.value;
  } else {
    base.triggerKind = 'sensorValue';
    base.op = cond.op === 'lt' ? 'lt' : 'gt';
    base.threshold = Number(cond.value);
  }
  return base;
}

/** A number field that is empty or not a number can't be saved (it would silently store 0). */
const isNumberLike = (value: unknown): boolean => value !== '' && value !== null && value !== undefined && !isNaN(Number(value));

/** Whether the focused edit sheet holds a saveable rule (gates «Guardar cambios»). Every
 *  field is read before branching so bindrjs tracks them all (create-automation.ts note). */
function canSaveEdit(effect: EditEffect): boolean {
  const setTo = effect.setTo;
  const threshold = effect.threshold;
  const kind = effect.valueKind;
  const triggerKind = effect.triggerKind;
  if (kind === 'number' && !isNumberLike(setTo)) return false;
  if (triggerKind === 'sensorValue' && !isNumberLike(threshold)) return false;
  return true;
}

/** The rule as «Guardar cambios» would store it right now, as one plain sentence. */
function editPreview(data: { devices: Device[]; sensors: Sensor[] }, effect: EditEffect): string {
  const reads = [effect.setTo, effect.time, effect.sensorState, effect.op, effect.threshold]; // tracked unconditionally
  if (!reads.length || !canSaveEdit(effect)) return 'Escribe el número que falta.';
  try {
    return effectSentence(data, buildEditedEffect(effect), false);
  } catch {
    return '';
  }
}

/** Inverse of buildEditState: reassemble the dynamic `trigger + arms` rule from the edited state.
 *  Mirrors the single-arm shape create-automation.ts's buildCreateEffect also produces, so an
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
