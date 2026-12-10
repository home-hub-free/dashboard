// Saving a rule from either sheet: add a new one, or replace an existing one in place, then
// re-pull the list. Each rule carries its stable row `id` (get-effects-dynamic → summaries).

import { closeOverlay } from "../../../components/overlay-modal/overlay-modal";
import { showToaster } from "../../../components/popup-message/popup-message";
import { EffectActions } from "../../../store/actions";
import { store } from "../../../store/store";
import { DuplicateEffectError, saveEffect, updateEffect } from "../../../utils/server/effects";
import { getEndPointData } from "../../../utils/server/base";
import { EditEffect, Effect } from "../automations.model";
import { findDuplicateEffect } from "../effect-canonical";
import { buildCreateEffect } from "./create-automation.effect";
import { CreateAutomationState } from "./create-automation.model";
import { buildEditedEffect, canSaveEdit } from "./edit-automation";

const toast = (message: string, timer: number) => showToaster({ from: 'bottom', message, timer });

/** Re-pull the canonical, server-side view of the rules into the store. */
export function reloadEffects() {
  return getEndPointData('get-effects-dynamic').then((effects: Effect[]) => {
    EffectActions.load(effects || []);
  });
}

/** Re-pull after a change that already succeeded: a refresh hiccup only warns (it must not
 *  read as the change itself having failed). */
export function reloadAfter(done: string, what: string) {
  return reloadEffects().catch((err) => {
    toast(`${done}, pero la lista no se refrescó. Recarga la página.`, 3000);
    console.warn(`automations-list: post-${what} refresh failed`, err);
  });
}

/** Replace rule `id` in place (hub /update-effect: same row id, same list position, arms
 *  rebuilt) and re-pull the list. The hub answers `{ ok: false }` — NOT an HTTP error the
 *  fetch helper would throw on — for an unknown id or a duplicate of another rule, so the
 *  body is read here: only a real replace closes the sheet and says «Rutina actualizada». */
function replaceEffect(id: number, effect: Effect, onFail: () => void) {
  updateEffect(id, effect)
    .then((res: any) => {
      if (res?.duplicate) {
        onFail();
        toast('Esa rutina ya existe', 2500);
        return;
      }
      if (res?.ok === false) throw new Error(res?.error || 'update-effect refused');
      closeOverlay();
      toast('Rutina actualizada', 2000);
      return reloadAfter('Se actualizó', 'edit');
    })
    .catch((err) => {
      onFail();
      toast('No se pudo actualizar la rutina', 2500);
      console.warn('automations-list: edit failed', err);
    });
}

/** «Guardar cambios» on the focused edit sheet. */
export function saveEditedEffect(effect: EditEffect) {
  if (effect.saving || !canSaveEdit(effect)) return;
  effect.saving = true;
  // Optimistic close (D5): the update POST resolving IS the save — close + confirm right
  // away rather than gating on a second round-trip that has nothing to do with whether the
  // edit itself succeeded.
  replaceEffect(effect.id, buildEditedEffect(effect), () => { effect.saving = false; });
}

/** Add a brand-new rule. Optimistic close (D5): the POST resolving IS the save — close +
 *  confirm immediately, then re-pull the dynamic server view in the background so the list
 *  reflects the canonical, server-assigned form. A refresh failure there only warns; it must
 *  never re-open the modal or read as the save having failed. */
function addEffect(built: Effect, state: CreateAutomationState) {
  saveEffect(built)
    .then(() => {
      closeOverlay();
      toast('Rutina guardada', 2000);
      return reloadAfter('Se guardó', 'save');
    })
    .catch((err) => {
      state.saving = false;
      if (err instanceof DuplicateEffectError) {
        // Belt case: the client pre-check missed it (stale local `effects`) but the
        // server's own D2 guard still caught it — same message, modal stays open either way.
        toast('Esa rutina ya existe', 2500);
      } else {
        toast('No se pudo guardar la rutina', 2500);
      }
      console.warn('automations-list: saveCreateEffect failed', err);
    });
}

/** Save on the builder sheet: a new rule, or (`state.editId` set) the replacement of an
 *  existing one. */
export function saveCreateEffect(state: CreateAutomationState) {
  if (state.saving) return; // in-flight guard (D5) — a double-tap can't fire a second create
  const built = buildCreateEffect(state);
  const editId = state.editId;
  if (editId != null) built.enabled = state.editEnabled; // editing never flips a rule on/off
  // Client pre-check (D2/3.2): catch the common case (re-tapping Save, or authoring a rule
  // that already exists) instantly, with zero round-trip — the server 409 in addEffect stays
  // as the belt for state the client's local store hasn't caught up with yet.
  // (When editing, the rule being replaced is not a duplicate of itself.)
  const others: Effect[] = (store.get('effects') || []).filter((effect: Effect) => editId == null || effect.id !== editId);
  if (findDuplicateEffect(built, others)) {
    toast('Esa rutina ya existe', 2500);
    return; // no POST; the modal stays open, `saving` was never set
  }
  state.saving = true;
  // Editing an existing rule: REPLACE it by id — never a second rule next to the old one.
  if (editId != null) replaceEffect(editId, built, () => { state.saving = false; });
  else addEffect(built, state);
}
