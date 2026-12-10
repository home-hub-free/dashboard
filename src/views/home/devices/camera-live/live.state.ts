/**
 * What one open camera lightbox keeps outside its bind data.
 *
 * NB updateOverlayData replaces the whole data blob and bindrjs's :attr handler
 * re-sets bound attributes unconditionally — re-setting a <video src> restarts
 * it. The rec <video> therefore carries NO :src: the clip is attached
 * imperatively, and the timeline zoom, pan and playhead are direct DOM writes.
 * All of that state lives here, never in the blob.
 */
import { showToaster } from "../../../../components/popup-message/popup-message";
import { Device } from "../devices.model";

/** Timeline zoom steps — how much of the day the viewport spans: a full day
 * down to 30 minutes (where 1 px ≈ 5 s, precise enough to tap a moment). */
export const TL_ZOOMS = [1, 4, 12, 48];
export const TL_ZOOM_LABELS: Record<number, string> = { 1: "24 h", 4: "6 h", 12: "2 h", 48: "30 min" };

export interface LiveView {
  device: Device;
  /** Seek to apply once the pending clip's metadata loads (timeline taps land mid-segment). */
  pendingSeekS: number;
  /** Live sound: an hls.js player over the recorder's live tee. */
  hlsPlayer: { destroy: () => void } | null;
  /** The track is `zoom × 100%` of the viewport; panning is native horizontal scroll. */
  zoom: number;
  /** Last known playhead position, as a fraction of the day. */
  playheadFrac: number;
  /** Last manual pan — pauses playhead auto-follow for a bit. */
  userScrollTs: number;
  /** Our own scrollLeft writes, ignored by the scroll handler. */
  progScrollTs: number;
  /** Throttles scrub-bubble preview frames (server grid is 15s). */
  lastThumbAt: number;
  /** Which clip the <video> actually has attached. Tracked here, NOT derived from
   * currentSrc — Chromium keeps a stale currentSrc after removeAttribute("src") + load(). */
  loadedClip: string;
  prefetched: Set<string>;
  prefetchTimer: number | null;
  attachDebounce: number | null;
  stripTimer: number | null;
  /** Draws the filmstrip for the visible window (set by whoever opens the lightbox). */
  redrawStrip: () => void;
}

export function newLiveView(device: Device): LiveView {
  return {
    device,
    pendingSeekS: 0,
    hlsPlayer: null,
    zoom: 1,
    playheadFrac: -1,
    userScrollTs: 0,
    progScrollTs: 0,
    lastThumbAt: 0,
    loadedClip: "",
    prefetched: new Set<string>(),
    prefetchTimer: null,
    attachDebounce: null,
    stripTimer: null,
    redrawStrip: () => undefined,
  };
}

export const oops = (message: string) => showToaster({ message, from: "bottom", timer: 2500 });

const find = <Found extends HTMLElement>(selector: string) => document.querySelector(selector) as Found | null;

export const tlScroll = () => find<HTMLElement>(".cam-tl-scroll");
export const tlTrack = () => find<HTMLElement>(".cam-tl-track");
export const tlStrip = () => find<HTMLElement>(".cam-tl-strip");
export const tlPlayhead = () => find<HTMLElement>(".cam-tl-playhead");
export const tlBubble = () => find<HTMLElement>(".cam-tl-bubble");
export const recVideo = () => find<HTMLVideoElement>(".cam-rec-video");
export const liveVideo = () => find<HTMLVideoElement>(".cam-live-hls");

/** An element a `:if` may have just created: give the render a frame or two before giving up. */
export async function whenRendered<Found extends HTMLElement>(look: () => Found | null): Promise<Found | null> {
  let element = look();
  for (let tries = 0; tries < 3 && !element; tries++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    element = look();
  }
  return element;
}

/** Where the pointer is along an element, as a fraction of its width. */
export function fractionAlong(clientX: number, box: DOMRect): number {
  return Math.min(1, Math.max(0, (clientX - box.left) / box.width));
}

/** Redraw the filmstrip after a short wait (day load, zoom, pan). */
export function scheduleStrip(view: LiveView, delay = 120) {
  if (view.stripTimer) clearTimeout(view.stripTimer);
  view.stripTimer = window.setTimeout(view.redrawStrip, delay);
}

export function clearTimers(view: LiveView) {
  if (view.prefetchTimer) clearTimeout(view.prefetchTimer);
  if (view.attachDebounce) clearTimeout(view.attachDebounce);
  if (view.stripTimer) clearTimeout(view.stripTimer);
}
