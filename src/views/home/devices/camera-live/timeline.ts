/** The lightbox's 24h timeline: zoom, pan, playhead and the scrub bubble. All imperative (see live.state.ts). */
import { dayRange, DAY_SECONDS, DecoratedSegment, segmentAt, thumbUrl, timeFormat } from "./recordings";
import { fractionAlong, LiveView, scheduleStrip, tlBubble, tlPlayhead, tlScroll, tlTrack, TL_ZOOMS, TL_ZOOM_LABELS } from "./live.state";

const pointerEvent = <Kind extends Event>() => (window as any).event as Kind | undefined;

export function hidePlayhead() {
  const playhead = tlPlayhead();
  if (playhead) playhead.style.opacity = "0";
}

export function hideBubble() {
  const bubble = tlBubble();
  if (bubble) bubble.style.display = "none";
}

function syncZoomUi(view: LiveView) {
  const label = document.querySelector(".cam-tl-zoom-label") as HTMLElement | null;
  if (label) label.textContent = TL_ZOOM_LABELS[view.zoom];
  const zoomOut = document.querySelector(".cam-tl-zoom-out") as HTMLButtonElement | null;
  const zoomIn = document.querySelector(".cam-tl-zoom-in") as HTMLButtonElement | null;
  if (zoomOut) zoomOut.disabled = view.zoom === TL_ZOOMS[0];
  if (zoomIn) zoomIn.disabled = view.zoom === TL_ZOOMS[TL_ZOOMS.length - 1];
}

/** What a zoom with no anchor keeps in place: the playhead when it's in view (zooming
 * homes in on what's playing), else the center of the current window. */
function defaultAnchor(view: LiveView, scroll: HTMLElement, viewW: number): { frac: number; viewX: number } {
  const playheadX = view.playheadFrac >= 0 ? view.playheadFrac * viewW * view.zoom - scroll.scrollLeft : -1;
  if (playheadX >= 0 && playheadX <= viewW) return { frac: view.playheadFrac, viewX: playheadX };
  return { frac: (scroll.scrollLeft + viewW / 2) / (viewW * view.zoom), viewX: viewW / 2 };
}

/** Re-window the timeline, keeping `anchorFrac` (a day fraction) under the same viewport x. */
export function applyZoom(view: LiveView, next: number, anchorFrac?: number, anchorViewX?: number) {
  const scroll = tlScroll();
  const track = tlTrack();
  if (!scroll || !track || next === view.zoom) return;
  const viewW = scroll.clientWidth || 1;
  const anchor = anchorFrac === undefined
    ? defaultAnchor(view, scroll, viewW)
    : { frac: anchorFrac, viewX: anchorViewX ?? viewW / 2 };
  view.zoom = next;
  track.style.width = `${next * 100}%`;
  scroll.dataset.zoom = String(next);
  view.progScrollTs = performance.now();
  scroll.scrollLeft = Math.max(0, anchor.frac * viewW * next - anchor.viewX);
  syncZoomUi(view);
  scheduleStrip(view);
}

/** One zoom step in (+1) or out (-1). */
export function zoomStep(view: LiveView, direction: 1 | -1) {
  const index = Math.min(Math.max(TL_ZOOMS.indexOf(view.zoom) + direction, 0), TL_ZOOMS.length - 1);
  applyZoom(view, TL_ZOOMS[index]);
}

/** Wheel / trackpad pinch over the bar zooms about the cursor. */
export function zoomWheel(view: LiveView) {
  const wheel = pointerEvent<WheelEvent>();
  const scroll = tlScroll();
  const track = tlTrack();
  if (!wheel || !scroll || !track) return;
  wheel.preventDefault();
  const index = TL_ZOOMS.indexOf(view.zoom);
  const nextIndex = wheel.deltaY < 0 ? Math.min(index + 1, TL_ZOOMS.length - 1) : Math.max(index - 1, 0);
  if (nextIndex === index) return;
  const frac = fractionAlong(wheel.clientX, track.getBoundingClientRect());
  applyZoom(view, TL_ZOOMS[nextIndex], frac, wheel.clientX - scroll.getBoundingClientRect().left);
}

/** Keep the playhead inside the zoomed window while a clip plays — unless
 * the user panned away recently (they're looking at something else). */
export function followPlayhead(view: LiveView) {
  const scroll = tlScroll();
  if (!scroll || view.zoom === 1 || view.playheadFrac < 0) return;
  if (performance.now() - view.userScrollTs < 4000) return;
  const viewW = scroll.clientWidth || 1;
  const left = view.playheadFrac * viewW * view.zoom;
  if (left < scroll.scrollLeft || left > scroll.scrollLeft + viewW) {
    view.progScrollTs = performance.now();
    scroll.scrollLeft = Math.max(0, left - viewW * 0.3);
  }
}

/** A pan the user made (not our own scrollLeft writes) pauses auto-follow.
 * Either kind re-windows the filmstrip. */
export function timelineScrolled(view: LiveView) {
  scheduleStrip(view, 150);
  if (performance.now() - view.progScrollTs < 250) return;
  view.userScrollTs = performance.now();
}

/** The playing <video> moved on: put the playhead where it is in the day. */
export function trackPlayhead(view: LiveView, data: any) {
  const element = (window as any).event?.target as HTMLVideoElement | undefined;
  const segment = (data.segments || []).find((candidate: DecoratedSegment) => candidate.clip === data.activeClip);
  const playhead = tlPlayhead();
  if (!element || !segment || !playhead || !data.selectedDay) return;
  const frac = (segment.start + element.currentTime - dayRange(data.selectedDay).start) / DAY_SECONDS;
  playhead.style.left = `${Math.min(100, Math.max(0, frac * 100)).toFixed(3)}%`;
  playhead.style.opacity = "1";
  view.playheadFrac = Math.min(1, Math.max(0, frac));
  followPlayhead(view);
}

/** Preview frame for the segment under the pointer. Throttled — the server snaps
 * offsets to a 15s grid anyway, so finer updates buy nothing; a gap under the
 * pointer collapses the card back to the time-only pill. */
function showBubbleFrame(view: LiveView, bubble: HTMLElement, segments: DecoratedSegment[], time: number) {
  const image = bubble.querySelector(".cam-tl-bubble-img") as HTMLImageElement | null;
  if (!image) return;
  const segment = segmentAt(segments, time);
  if (!segment) {
    bubble.classList.remove("has-thumb");
    return;
  }
  const want = thumbUrl(segment, time - segment.start);
  if (image.dataset.want !== want && performance.now() - view.lastThumbAt > 150) {
    view.lastThumbAt = performance.now();
    image.dataset.want = want;
    image.src = want;
  }
  bubble.classList.add("has-thumb");
}

/** Viewport coordinates: the bubble is a SIBLING of the scroll viewport (anything
 * above the bar would be clipped inside it), so its x is the track position
 * minus the pan, clamped into the visible window. */
function placeBubble(bubble: HTMLElement, scroll: HTMLElement, trackX: number) {
  const pad = 26;
  const viewW = scroll.clientWidth || 0;
  const left = Math.min(viewW - pad, Math.max(pad, trackX - scroll.scrollLeft));
  bubble.style.left = `${scroll.offsetLeft + left}px`;
  bubble.style.top = `${scroll.offsetTop}px`;
  bubble.style.display = "flex";
}

/** Scrub bubble — a preview frame + the exact hh:mm under the pointer, so a
 * tap is trustworthy before it's committed. */
export function hoverTimeline(view: LiveView, data: any) {
  const pointer = pointerEvent<PointerEvent>();
  const track = tlTrack();
  const scroll = tlScroll();
  const bubble = tlBubble();
  if (!pointer || !track || !scroll || !bubble || !data.selectedDay) return;
  const box = track.getBoundingClientRect();
  const frac = fractionAlong(pointer.clientX, box);
  const time = dayRange(data.selectedDay).start + frac * DAY_SECONDS;
  const timeLabel = bubble.querySelector(".cam-tl-bubble-time") as HTMLElement | null;
  if (timeLabel) timeLabel.textContent = timeFormat.format(new Date(time * 1000));
  showBubbleFrame(view, bubble, data.segments || [], time);
  placeBubble(bubble, scroll, frac * box.width);
}
