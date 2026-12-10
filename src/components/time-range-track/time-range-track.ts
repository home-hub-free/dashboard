// A direct-manipulation 24-hour time picker: drag a handle (or, in "range"
// mode, the filled window between two handles) along a horizontal rail with a
// 15-minute snap. Built for EFFECT_CREATION_REPAIR's D3 ruling (the automation
// "between"/"before"/"after"/"at" time guard) — see
// docs/plans/EFFECT_CREATION_REPAIR.md.
//
// WHY THIS IS A PLAIN CLASS, NOT A bindrjs TEMPLATE COMPONENT: a drag needs to
// move a handle on every `pointermove` — dozens of times a second, mid-gesture,
// with no "commit" in between. bindrjs re-renders a whole template string off a
// Proxy-tracked object; routing 60fps position updates through that would be
// visibly janky (a full-string re-render per pixel) and would trip straight
// into exactly what DESIGN.md §7 warns stylists about (reassign-to-re-render,
// `:selected` quirks, loop-var substitution) for zero benefit — nothing here is
// a *list*, it's one widget continuously repainting itself. So this class owns
// a plain DOM subtree directly: the constructor takes a mount element and
// paints into it once, then every drag/keyboard/typed-input update mutates
// that same subtree's inline styles/text directly, never through a template
// re-render. A bindrjs view that wants one of these mounts it into an empty
// `<div>` inside its own template and never touches that div's insides itself
// again — the same pattern `media-enroll.ts`'s VoiceSession/FaceSession use to
// hand a live `<canvas>`/`<video>` a stable DOM home bindrjs won't recreate.
//
// Value contract: {from, to} in "range" mode, {at} in "point" mode — always
// 24h "HH:MM" strings. `onChange` fires on every COMMIT (a pointerup, an
// arrow-key step, or a typed/native `type="time"` change) — never mid-drag, so
// a consumer that POSTs on change is never spammed by a single drag gesture.
//
// See dashboard/UI-LIBRARY.md for the catalog entry + the /ui-kit.html demo.

export type TimeRangeTrackMode = "range" | "point";

export interface TimeRangeTrackRangeValue {
  from: string; // "HH:MM"
  to: string; // "HH:MM"
}

export interface TimeRangeTrackPointValue {
  at: string; // "HH:MM"
}

export type TimeRangeTrackValue = TimeRangeTrackRangeValue | TimeRangeTrackPointValue;

export interface TimeRangeTrackOptions {
  mode: TimeRangeTrackMode;
  value: TimeRangeTrackValue;
  onChange: (value: TimeRangeTrackValue) => void;
}

type HandleKind = "from" | "to" | "at";

import { MINUTES_PER_DAY, SNAP_MINUTES, clampFrom, clampTo, formatHHMM, normalize, parseHHMM, snap } from "./clock";
import { pairFromValue } from "./value";
import { TrackParts, paintBubbles, paintFill, paintTemplate, positionHandle } from "./paint";

export class TimeRangeTrack {
  private readonly mount: HTMLElement;
  private readonly mode: TimeRangeTrackMode;
  private readonly isRange: boolean;
  private readonly onChangeCb: (value: TimeRangeTrackValue) => void;
  private readonly primaryKind: HandleKind;

  // Minutes-since-midnight is the single source of truth; HH:MM strings are
  // derived only at the edges (paint + onChange). `bMinutes` is meaningless in
  // "point" mode (kept equal to `aMinutes`, never read there).
  private aMinutes: number;
  private bMinutes: number;

  private parts!: TrackParts;

  /** Which handle (or, range mode, "window" for a window-body drag) is
   * currently pointer-captured. Null when nothing is being dragged. */
  private dragging: HandleKind | "window" | null = null;
  private windowDragStart = { a: 0, b: 0, frac: 0 };
  /** Re-places the bubbles when the rail's width changes (a sheet still growing
   * open, a rotated phone) — their clamp/merge geometry is measured in px. */
  private resizeObserver: ResizeObserver | null = null;

  constructor(mountEl: HTMLElement, options: TimeRangeTrackOptions) {
    this.mount = mountEl;
    this.mode = options.mode;
    this.isRange = this.mode === "range";
    this.onChangeCb = options.onChange;
    this.primaryKind = this.mode === "range" ? "from" : "at";

    // A value the widget is handed is clamped like every other entry point, so
    // it never DISPLAYS a from===to window (e.g. a stored effect with from===to).
    const initial = pairFromValue(this.isRange, options.value, 0, 0);
    this.aMinutes = initial.a;
    this.bMinutes = initial.b;

    this.mount.classList.add("time-track");
    this.mount.dataset.mode = this.mode;
    this.paintDom();
  }

  /** Programmatic value update (e.g. loading a different staged arm into an
   * already-mounted editor). Does NOT fire onChange — the caller already has
   * the value it's pushing in; re-notifying it of its own write would be a
   * feedback loop. */
  setValue(value: TimeRangeTrackValue): void {
    const next = pairFromValue(this.isRange, value, this.aMinutes, this.bMinutes);
    this.aMinutes = next.a;
    this.bMinutes = next.b;
    this.paintPositions();
    this.syncInputs();
  }

  /** Release this instance's DOM. setPointerCapture means a drag never needed
   * a document-level listener, so clearing the mount's subtree is the whole
   * teardown — nothing else to unhook. */
  destroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.mount.innerHTML = "";
  }

  private currentValue(): TimeRangeTrackValue {
    return this.mode === "range"
      ? { from: formatHHMM(this.aMinutes), to: formatHHMM(this.bMinutes) }
      : { at: formatHHMM(this.aMinutes) };
  }

  private commit(): void {
    this.onChangeCb(this.currentValue());
  }

  // ---- initial DOM + wiring -------------------------------------------------

  private paintDom(): void {
    const isRange = this.isRange;
    this.parts = paintTemplate(this.mount, isRange, this.primaryKind);

    this.wireHandle(this.parts.handleA, this.primaryKind);
    if (this.parts.handleB) this.wireHandle(this.parts.handleB, "to");
    if (isRange) this.wireWindowDrag();
    this.wireInput(this.parts.inputA, this.primaryKind);
    if (this.parts.inputB) this.wireInput(this.parts.inputB, "to");

    this.paintPositions();
    this.syncInputs();

    if (typeof ResizeObserver === "function") {
      this.resizeObserver?.disconnect();
      this.resizeObserver = new ResizeObserver(() => this.paintBubbles());
      this.resizeObserver.observe(this.parts.rail);
    }
  }

  private wireHandle(handle: HTMLElement, kind: HandleKind): void {
    const get = () => (kind === "to" ? this.bMinutes : this.aMinutes);
    // Shared by BOTH the pointermove and keydown listeners below — the min-gap
    // clamp (1.3) lands in both the drag and the keyboard-arrow mutation paths
    // from this one spot.
    const set = (minute: number) => {
      if (kind === "to") this.bMinutes = clampTo(this.isRange, this.aMinutes, minute);
      else this.aMinutes = clampFrom(this.isRange, minute, this.bMinutes);
    };

    handle.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      handle.focus({ preventScroll: true }); // preventDefault above can suppress default focus-on-press
      this.dragging = kind;
      handle.classList.add("dragging");
    });

    handle.addEventListener("pointermove", (event) => {
      if (this.dragging !== kind) return;
      set(snap(this.fracFromClientX(event.clientX) * MINUTES_PER_DAY));
      this.paintPositions();
    });

    const endDrag = (event: PointerEvent) => {
      if (this.dragging !== kind) return;
      this.finishDrag([handle], handle, event);
    };
    handle.addEventListener("pointerup", endDrag);
    handle.addEventListener("pointercancel", endDrag);

    handle.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      set(normalize(get() + (event.key === "ArrowLeft" ? -SNAP_MINUTES : SNAP_MINUTES)));
      this.paintPositions();
      this.syncInputs();
      this.commit();
    });
  }

  /** Range mode only: dragging the fill itself shifts BOTH handles by the same
   * delta, preserving the window's duration — including across a midnight
   * wrap, since both ends just move mod 1440 and stay wrapped either way. */
  private wireWindowDrag(): void {
    const fills = Array.from(this.mount.querySelectorAll<HTMLElement>(".tt-fill"));

    fills.forEach((fill) => {
      fill.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        fill.setPointerCapture(event.pointerId);
        this.dragging = "window";
        this.windowDragStart = { a: this.aMinutes, b: this.bMinutes, frac: this.fracFromClientX(event.clientX) };
        fills.forEach((element) => element.classList.add("dragging"));
      });

      fill.addEventListener("pointermove", (event) => {
        if (this.dragging !== "window") return;
        const deltaMin = snap((this.fracFromClientX(event.clientX) - this.windowDragStart.frac) * MINUTES_PER_DAY);
        // No min-gap clamp needed here (1.3): shifting both endpoints by the
        // IDENTICAL delta mod 1440 leaves forwardDistance(a, b) exactly
        // unchanged (both sides of the subtraction shift by the same amount),
        // so a window that was already valid when the drag started — guaranteed,
        // since every OTHER mutation path (handle drag/keyboard, native input,
        // setValue, the constructor) enforces the floor — cannot become invalid
        // here. Preserving duration exactly is also this gesture's whole
        // contract: "shifts both handles... preserving the window's duration."
        this.aMinutes = normalize(this.windowDragStart.a + deltaMin);
        this.bMinutes = normalize(this.windowDragStart.b + deltaMin);
        this.paintPositions();
      });

      const endDrag = (event: PointerEvent) => {
        if (this.dragging !== "window") return;
        this.finishDrag(fills, fill, event);
      };
      fill.addEventListener("pointerup", endDrag);
      fill.addEventListener("pointercancel", endDrag);
    });
  }

  /** Shared drag-release path: clear the dragging state/class, release capture
   * (best-effort — pointercancel may have already released it), then commit. */
  private finishDrag(dragClassEls: HTMLElement[], capturedEl: HTMLElement, event: PointerEvent): void {
    this.dragging = null;
    dragClassEls.forEach((el) => el.classList.remove("dragging"));
    try {
      capturedEl.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
    this.syncInputs();
    this.commit();
  }

  private wireInput(input: HTMLInputElement, kind: HandleKind): void {
    input.addEventListener("change", () => {
      const parsed = parseHHMM(input.value);
      if (parsed === null) {
        // Empty/invalid (e.g. a cleared field) — revert the input, leave state alone.
        input.value = formatHHMM(kind === "to" ? this.bMinutes : this.aMinutes);
        return;
      }
      const snapped = snap(parsed); // keep the 15-min grid honest from BOTH entry paths
      // Min-gap clamp (1.3): a committed value that would collapse the window
      // below the floor snaps back to the nearest legal one — the input then
      // shows that clamped value (via syncInputs below), not what was typed.
      if (kind === "to") this.bMinutes = clampTo(this.isRange, this.aMinutes, snapped);
      else this.aMinutes = clampFrom(this.isRange, snapped, this.bMinutes);
      this.paintPositions();
      this.syncInputs();
      this.commit();
    });
  }

  // ---- geometry --------------------------------------------------------------

  private fracFromClientX(clientX: number): number {
    const box = this.parts.rail.getBoundingClientRect();
    if (box.width === 0) return 0;
    return Math.min(1, Math.max(0, (clientX - box.left) / box.width));
  }

  private paintPositions(): void {
    if (this.isRange) paintFill(this.mount, this.aMinutes, this.bMinutes);
    positionHandle(this.parts.handleA, this.aMinutes);
    if (this.parts.handleB) positionHandle(this.parts.handleB, this.bMinutes);
    this.paintBubbles();
  }

  private paintBubbles(): void {
    paintBubbles(this.parts, this.aMinutes, this.bMinutes);
  }

  private syncInputs(): void {
    this.parts.inputA.value = formatHHMM(this.aMinutes);
    if (this.parts.inputB) this.parts.inputB.value = formatHHMM(this.bMinutes);
  }
}
