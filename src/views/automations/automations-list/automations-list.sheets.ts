// The two rutina sheets and which one a rule opens.
// A SIMPLE single-arm rule opens a FOCUSED sheet (not the cascading builder): device +
// sensor identity are fixed, only the action value + trigger predicate are editable.
// Any other editable rule (several actions, or an action with a time/day condition)
// opens the BUILDER pre-filled with its trigger and every action. Both save in place via
// /update-effect — the rule keeps its id + list position; nothing is ever added.

import { closeOverlay, getOverlayData, openOverlay } from "../../../components/overlay-modal/overlay-modal";
import { showToaster } from "../../../components/popup-message/popup-message";
import { getGlobalPosition } from "../../../utils/utils.service";
import { Device } from "../../home/devices/devices.model";
import { Sensor } from "../../home/sensors/sensors.model";
import { EditEffect, Effect } from "../automations.model";
import CreateAutomationOverlay from "../overlay-views/create-automation-overlay.html?raw";
import EditAutomationOverlay from "../overlay-views/edit-automation-overlay.html?raw";
import { saveCreateEffect, saveEditedEffect } from "./automations-list.save";
import {
  cancelArmEdit, editArm, filterTargets, removeArm, setBool, setChannel, setComparison, setDevice, setDow,
  setGuardType, setSensor, setSensorBool, setTimeOp, setTriggerMode, setValueToCheck, stageArm,
} from "./create-automation";
import { canStageArm } from "./create-automation.arm";
import { destroyCreateAutomationTracks } from "./create-automation.dom";
import { computeHint, computePreview, reviewReady } from "./create-automation.hints";
import { CreateAutomationState } from "./create-automation.model";
import { hydratePrefilledBuilder, stateFromEffect } from "./create-automation.prefill";
import {
  buildEditState, canSaveEdit, destroyEditTimeTrack, editPreview, isSimpleEditable, mountEditTimeTrack,
} from "./edit-automation";

type Rect = ReturnType<typeof getGlobalPosition>;

/** Both rutina sheets (builder + focused edit) are tall forms: give them the same near-full
 *  height the agenda/device sheets use, so Save isn't cut off below the fold on a laptop. */
const SHEET_PADDING = { x: 10, y: 60 };

const notEditable = () => showToaster({ from: 'bottom', message: 'Esta rutina no se puede editar', timer: 2000 });

/** Whether a rule gets the ✎ at all (see Effect.editable). */
export function canEdit(effect: Effect, devices: Device[], sensors: Sensor[]): boolean {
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

/** The builder sheet — empty for «Agregar rutina», pre-filled (`state.editId` set) for
 *  the ✎ on a rule with several actions. See create-automation.ts for the field handlers. */
export function openBuilder(state: CreateAutomationState, rect: Rect) {
  openOverlay({
    template: CreateAutomationOverlay,
    data: state,
    actions: {
      setTriggerMode, setSensor, setSensorBool, setValueToCheck, setComparison,
      setDevice, setBool, setChannel, setGuardType, setTimeOp, setDow, filterTargets,
      stageArm, editArm, removeArm, cancelArmEdit, canStageArm, computeHint, computePreview, reviewReady,
      save: (createAutomation: CreateAutomationState) => saveCreateEffect(createAutomation),
    },
    onClose: () => destroyCreateAutomationTracks(),
    startRect: rect,
    padding: SHEET_PADDING,
  });
}

/** The ✎ on a rule the focused sheet can't hold: the builder, pre-filled. */
function openPrefilledBuilder(effect: Effect, devices: Device[], sensors: Sensor[], rect: Rect) {
  const state = stateFromEffect(effect, devices, sensors);
  if (!state) return notEditable();
  openBuilder(state, rect);
  // The pre-filled <select>s/number inputs and the time tracks are native/imperative
  // DOM bindrjs can't pre-set — fill them once the sheet's markup is really there.
  whenOverlayReady('#create-automation', (live) => live?.editId === effect.id, hydratePrefilledBuilder);
}

/** The ✎ on a simple single-arm rule: the focused edit sheet. */
function openFocusedEdit(effect: Effect, devices: Device[], sensors: Sensor[], rect: Rect) {
  const edit = buildEditState(effect, devices, sensors);
  if (!edit) return notEditable();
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
      saveEdit: (effect: EditEffect) => saveEditedEffect(effect),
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

/** Open the sheet that can edit `effect` without changing anything it doesn't show. */
export function openEffectEditor(effect: Effect, devices: Device[], sensors: Sensor[], rect: Rect) {
  if (isSimpleEditable(effect)) openFocusedEdit(effect, devices, sensors, rect);
  else openPrefilledBuilder(effect, devices, sensors, rect);
}
