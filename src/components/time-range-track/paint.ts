import { MINUTES_PER_DAY, formatHHMM } from "./clock";

/** Smallest gap (px) two value bubbles keep between them before they merge into one. */
const BUBBLE_GAP_PX = 6;

const RANGE_TEMPLATE = `
  <div class="tt-rail">
    <div class="tt-track" aria-hidden="true">
      <div class="tt-fill" data-seg="a"></div>
      <div class="tt-fill tt-fill--wrap" data-seg="b"></div>
    </div>
    <div class="tt-handle" data-kind="from" role="slider" tabindex="0"
      aria-orientation="horizontal" aria-label="Hora de inicio"
      aria-valuemin="0" aria-valuemax="1439"><span class="tt-bubble"></span></div>
    <div class="tt-handle" data-kind="to" role="slider" tabindex="0"
      aria-orientation="horizontal" aria-label="Hora de fin"
      aria-valuemin="0" aria-valuemax="1439"><span class="tt-bubble"></span></div>
  </div>
  <div class="tt-inputs">
    <div class="form-group"><label>Desde</label><input type="time" step="900" class="tt-input" data-kind="from" /></div>
    <div class="form-group"><label>Hasta</label><input type="time" step="900" class="tt-input" data-kind="to" /></div>
  </div>
`;

const POINT_TEMPLATE = `
  <div class="tt-rail">
    <div class="tt-track" aria-hidden="true"></div>
    <div class="tt-handle" data-kind="at" role="slider" tabindex="0"
      aria-orientation="horizontal" aria-label="Hora"
      aria-valuemin="0" aria-valuemax="1439"><span class="tt-bubble"></span></div>
  </div>
  <div class="tt-inputs">
    <div class="form-group"><label>A las</label><input type="time" step="900" class="tt-input" data-kind="at" /></div>
  </div>
`;

/** The widget's own DOM subtree, found once after the template is painted.
 * `handleB`/`inputB` exist in range mode only. */
export interface TrackParts {
  mount: HTMLElement;
  rail: HTMLElement;
  handleA: HTMLElement;
  handleB: HTMLElement | null;
  inputA: HTMLInputElement;
  inputB: HTMLInputElement | null;
}

export function paintTemplate(mount: HTMLElement, isRange: boolean, primaryKind: string): TrackParts {
  mount.innerHTML = isRange ? RANGE_TEMPLATE : POINT_TEMPLATE;
  return {
    mount,
    rail: mount.querySelector(".tt-rail")!,
    handleA: mount.querySelector(`.tt-handle[data-kind="${primaryKind}"]`)!,
    handleB: isRange ? mount.querySelector('.tt-handle[data-kind="to"]') : null,
    inputA: mount.querySelector(`.tt-input[data-kind="${primaryKind}"]`)!,
    inputB: isRange ? mount.querySelector('.tt-input[data-kind="to"]') : null,
  };
}

export function paintFill(mount: HTMLElement, first: number, second: number): void {
  const segA = mount.querySelector('.tt-fill[data-seg="a"]') as HTMLElement;
  const segB = mount.querySelector('.tt-fill[data-seg="b"]') as HTMLElement;
  if (first <= second) {
    segA.style.left = `${(first / MINUTES_PER_DAY) * 100}%`;
    segA.style.width = `${((second - first) / MINUTES_PER_DAY) * 100}%`;
    segB.style.display = "none";
  } else {
    // Wraps past midnight: render as [a, 24:00) + [00:00, b].
    segA.style.left = `${(first / MINUTES_PER_DAY) * 100}%`;
    segA.style.width = `${((MINUTES_PER_DAY - first) / MINUTES_PER_DAY) * 100}%`;
    segB.style.display = second > 0 ? "" : "none";
    segB.style.left = "0%";
    segB.style.width = `${(second / MINUTES_PER_DAY) * 100}%`;
  }
}

export function positionHandle(handle: HTMLElement, minutes: number): void {
  const leftPct = (minutes / MINUTES_PER_DAY) * 100;
  handle.style.left = `${leftPct}%`;
  handle.setAttribute("aria-valuenow", String(minutes));
  handle.setAttribute("aria-valuetext", formatHHMM(minutes));
}

/** Put one bubble's centre at `wanted` rail px (clamped into the rail), expressed
 * as an offset from its handle's own centre. */
function placeBubble(bubble: HTMLElement, railWidth: number, handleCenter: number, wanted: number) {
  const half = (bubble.offsetWidth || 34) / 2;
  const center = Math.min(railWidth - half, Math.max(half, wanted));
  bubble.style.left = `${12 + (center - handleCenter)}px`;
  bubble.style.transform = "translateX(-50%)";
  return { center, half };
}

/** Paint the floating value bubbles. Each handle carries its own bubble, clamped
 * so it never spills past the rail's ends. In range mode two handles that sit
 * close together (the default 08:00–09:00 window is ~4% of the rail) would stack
 * their bubbles into one unreadable blob — so when they would collide, the `to`
 * bubble is hidden and the `from` bubble becomes ONE merged label
 * («08:00 – 09:00») centred between the two handles.
 *
 * Bubble geometry crosses a coordinate-space boundary: a handle sits at a
 * percentage of the RAIL, but its bubble's `left` is relative to the HANDLE. So
 * the wanted centre is computed in rail px (clamped into the rail), then
 * re-expressed as an offset from the handle's own centre — 12px, half its 24px
 * width. Skipped while unlaid-out (width 0, e.g. inside a hidden sheet): the CSS
 * default centres each bubble on its handle until the next real paint. */
export function paintBubbles(parts: TrackParts, aMinutes: number, bMinutes: number): void {
  const bubbleA = parts.handleA.querySelector<HTMLElement>(".tt-bubble");
  const bubbleB = parts.handleB?.querySelector<HTMLElement>(".tt-bubble") ?? null;
  if (!bubbleA) return;
  const labelA = formatHHMM(aMinutes);
  const labelB = formatHHMM(bMinutes);
  bubbleA.textContent = labelA;
  if (bubbleB) {
    bubbleB.textContent = labelB;
    bubbleB.hidden = false;
  }
  parts.mount.classList.remove("tt-merged");

  const railWidth = parts.rail.getBoundingClientRect().width;
  if (railWidth === 0) return;
  const centerOf = (minutes: number) => (minutes / MINUTES_PER_DAY) * railWidth;

  const centerA = centerOf(aMinutes);
  const first = placeBubble(bubbleA, railWidth, centerA, centerA);
  if (!bubbleB) return;
  const centerB = centerOf(bMinutes);
  const second = placeBubble(bubbleB, railWidth, centerB, centerB);
  // Collision is judged on where the two bubbles actually LAND (after the edge
  // clamp), with a small breathing gap between them.
  if (Math.abs(first.center - second.center) >= first.half + second.half + BUBBLE_GAP_PX) return;
  bubbleB.hidden = true;
  bubbleA.textContent = `${labelA} – ${labelB}`;
  parts.mount.classList.add("tt-merged");
  placeBubble(bubbleA, railWidth, centerA, (centerA + centerB) / 2);
}
