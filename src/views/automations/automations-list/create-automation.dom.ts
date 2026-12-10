// The builder's imperative DOM: its time tracks and the native controls bindrjs cannot reset.
//
// TIME-TRACK MOUNTING: the overlay's content is rendered by bindrjs setting
// `.content.innerHTML` to the WHOLE template string once per open (see overlay-modal.ts);
// after that, this template's own `:if`/`:foreach` regions react normally (bindrjs's usual
// fine-grained reactivity — DESIGN.md §7 applies to THOSE). A `TimeRangeTrack` is a plain,
// non-bindrjs DOM subtree (time-range-track.ts's own header explains why), so it is mounted
// imperatively into an empty container div AFTER the container appears in the DOM: every
// handler that flips a gate revealing a time-track container (choosing the "Time of day"
// trigger, choosing a time-of-day guard op) schedules a mount on a `setTimeout(0)` (the gate
// itself renders synchronously, but a deferred tick is the documented, defensive pattern for
// this codebase — see the plan's executor brief) and always `destroy()`s any previous
// instance first, so flipping a gate back and forth never leaves two live instances or a
// stale one pointing at a detached node. Instances live in the module-level `tracks` registry
// (NOT on `CreateAutomationState`) because a class instance is a plain object and bindrjs's
// reactive layer recursively Proxies every plain-object property it's handed — wrapping a
// TimeRangeTrack (and, transitively, the raw DOM elements it holds) in a Proxy is exactly the
// kind of foot-gun overlay-modal.ts's own `teardownTimer`/`onCloseHook` module-level `let`s
// already sidestep for the same reason.

import {
  TimeRangeTrack,
  type TimeRangeTrackPointValue,
  type TimeRangeTrackRangeValue,
} from "../../../components/time-range-track/time-range-track";
import { CreateAutomationState } from "./create-automation.model";

/** The live time tracks (see the file header for why they can't live on CreateAutomationState). */
export const tracks: { when: TimeRangeTrack | null; guard: TimeRangeTrack | null } = { when: null, guard: null };

export function mountWhenTrack(state: CreateAutomationState): void {
  const el = document.getElementById("ca-when-time-mount");
  if (!el) return;
  tracks.when?.destroy();
  tracks.when = new TimeRangeTrack(el, {
    mode: "point",
    value: { at: state.time || "08:00" },
    onChange: (trackValue) => {
      state.time = (trackValue as TimeRangeTrackPointValue).at;
    },
  });
}

export function mountGuardTrack(state: CreateAutomationState): void {
  const el = document.getElementById("ca-guard-time-mount");
  if (!el || !state.timeOp) return;
  tracks.guard?.destroy();
  if (state.timeOp === "between") {
    tracks.guard = new TimeRangeTrack(el, {
      mode: "range",
      value: { from: state.timeFrom || "08:00", to: state.timeTo || "09:00" },
      onChange: (trackValue) => {
        const range = trackValue as TimeRangeTrackRangeValue;
        state.timeFrom = range.from;
        state.timeTo = range.to;
      },
    });
  } else {
    tracks.guard = new TimeRangeTrack(el, {
      mode: "point",
      value: { at: state.timeFrom || "08:00" },
      onChange: (trackValue) => {
        state.timeFrom = (trackValue as TimeRangeTrackPointValue).at;
      },
    });
  }
}

/** Overlay `onClose` hook (every close path — Save success, backdrop, superseded-by-another-
 *  overlay) — releases both tracks so a stale instance never lingers into the next session. */
export function destroyCreateAutomationTracks(): void {
  tracks.when?.destroy();
  tracks.when = null;
  tracks.guard?.destroy();
  tracks.guard = null;
}

// ---------------------------------------------------------------------------
// Native-control resync — a SEPARATE gotcha from the time-track mounting above, worth its
// own note: bindrjs's `:value="expr"` binding (there is no dedicated "value" handler type —
// it falls through to the generic `attr` one) only ever calls `element.setAttribute("value",
// x)`. Per the HTML spec, that only updates what a <select>/<input> DISPLAYS while the
// control's "dirty value flag" is still false — i.e. before the user has ever picked/typed
// into it. Once they have, the browser's own live value takes over and further
// `setAttribute` calls are silently ignored (they still land, just not visibly). So a
// PROGRAMMATIC reset of `state.device`/`state.setTo`/`state.threshold` (stageArm's
// resetEditor, editArm loading a different arm, setDevice/setSensor clearing the
// now-irrelevant value for a freshly picked device/sensor) updates the reactive state
// correctly, but can leave the on-screen control showing a stale, already-dirtied value —
// caught the same way as the dependency-tracking bug in create-automation.arm.ts (a Playwright screenshot, not an
// assertion). Fixed the same way DOM-owning code elsewhere in this codebase (TimeRangeTrack
// itself, media-enroll.ts's live video/canvas) handles a case bindrjs's own reactivity
// can't: reach into the DOM directly and set the LIVE `.value` PROPERTY (not the attribute).
// These three are the only native form controls this flow ever resets out from under the
// user (the rest are custom `.toggle-button`s, which correctly re-render from `:class:active`
// every time since there's no separate browser-native "dirty" value to fight).
export function syncNativeControls(state: CreateAutomationState): void {
  const sensorSel = document.getElementById("ca-sensor-select") as HTMLSelectElement | null;
  if (sensorSel) sensorSel.value = state.sensor?.id ?? "null";

  const deviceSel = document.getElementById("ca-device-select") as HTMLSelectElement | null;
  if (deviceSel) deviceSel.value = state.device?.id ?? "null";

  const setToInput = document.getElementById("ca-setto-input") as HTMLInputElement | null;
  if (setToInput) setToInput.value = state.setTo === null || state.setTo === undefined ? "" : String(state.setTo);

  const thresholdInput = document.getElementById("ca-threshold-input") as HTMLInputElement | null;
  if (thresholdInput) thresholdInput.value = state.threshold ?? "";
}
