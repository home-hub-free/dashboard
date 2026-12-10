/** Footage review inside the camera lightbox: which clip the <video> plays, and from where. */
import { getOverlayData, updateOverlayData } from "../../../../components/overlay-modal/overlay-modal";
import { fetchRecordingCameras, fetchRecordingSegments } from "../../../../utils/server/recordings";
import { stopLiveAudio } from "./live-audio";
import { fractionAlong, LiveView, recVideo, scheduleStrip, whenRendered } from "./live.state";
import { dayLabel, dayRange, DAY_SECONDS, decorateSegments, DecoratedSegment, segmentAt, thumbUrl } from "./recordings";
import { followPlayhead, hidePlayhead } from "./timeline";

/** Tap-through settle window: while taps keep landing, navigation is pure
 * still-frames; the real clip only attaches after this long without a tap.
 * Only raw timeline taps settle — filmstrip cells and moment chips are
 * deliberate "go here" gestures and attach immediately. */
const TAP_SETTLE_MS = 200;

const isLoaded = (view: LiveView, segment: DecoratedSegment): boolean =>
  view.loadedClip === segment.clip && !!recVideo();

/** Pull one clip into the browser HTTP cache (clip URLs are token-stable +
 * Cache-Control immutable, so the <video> range requests are then served locally). */
async function prefetch(view: LiveView, segment: DecoratedSegment | undefined) {
  if (!segment || view.prefetched.has(segment.clip)) return;
  view.prefetched.add(segment.clip);
  try {
    const response = await fetch(segment.clip);
    if (!response.ok) throw new Error(String(response.status));
    await response.blob(); // drain → the cache entry is complete + range-servable
  } catch {
    view.prefetched.delete(segment.clip);
  }
}

/** Next-segment prefetch: a beat after playback starts (so it never races the
 * current clip's own buffering), warm the next clip, then the previous one —
 * auto-advance and forward taps start warm instead of cold. */
function schedulePrefetch(view: LiveView, clip: string) {
  if (view.prefetchTimer) clearTimeout(view.prefetchTimer);
  view.prefetchTimer = window.setTimeout(async () => {
    const live = getOverlayData();
    if (live?.mode !== "rec") return;
    const segments: DecoratedSegment[] = live.segments || [];
    const index = segments.findIndex((segment) => segment.clip === clip);
    if (index === -1) return;
    await prefetch(view, segments[index + 1]);
    await prefetch(view, segments[index - 1]);
  }, 1500);
}

async function attachClip(view: LiveView, segment: DecoratedSegment, seekS: number) {
  const element = await whenRendered(recVideo);
  if (!element) return;
  if (view.loadedClip === segment.clip) {
    view.pendingSeekS = 0;
    element.currentTime = seekS;
    element.play().catch(() => undefined);
    return;
  }
  // #t= media fragment: the browser fetches AT the target offset right away,
  // instead of loading metadata from the head and only then seeking (a whole
  // round-trip saved on every landing). pendingSeekS stays as belt-and-braces
  // — applySeek only corrects if the fragment didn't take.
  view.pendingSeekS = seekS;
  view.loadedClip = segment.clip;
  element.poster = thumbUrl(segment, seekS); // instant visual while the bytes arrive
  element.src = seekS > 0 ? `${segment.clip}#t=${Math.floor(seekS)}` : segment.clip;
  element.play().catch(() => undefined);
}

function attachNow(view: LiveView, segment: DecoratedSegment, seekS: number) {
  attachClip(view, segment, seekS);
  schedulePrefetch(view, segment.clip);
}

/** Still-frame preview: unload the element (stops the old clip's audio and
 * buffering immediately) and paint the target frame as its poster. */
function showStill(view: LiveView, segment: DecoratedSegment, seekS: number) {
  const element = recVideo();
  if (!element) return;
  view.loadedClip = "";
  element.removeAttribute("src");
  element.load();
  element.poster = thumbUrl(segment, seekS);
}

/** Swap the player to one segment (optionally starting mid-clip).
 *
 * Tap-through (`settle: true` — timeline taps) is STILL-FRAME navigation: the
 * tap instantly shows the target moment's frame (the video's poster on an
 * unloaded element) and only after the taps stop for TAP_SETTLE_MS does the
 * real clip attach. Same-clip jumps skip all of it — pure in-buffer currentTime
 * seeks. Auto-advance and entry autoplay attach immediately (no settle).
 *
 * No duration in the readout — the native video controls already show
 * elapsed/length, and two time pairs on one row read as overlapping stamps. */
export function playSegment(view: LiveView, data: any, segment: DecoratedSegment, seekS = 0, settle = false) {
  hidePlayhead();
  if (data.selectedDay) {
    view.playheadFrac = (segment.start + seekS - dayRange(data.selectedDay).start) / DAY_SECONDS;
  }
  view.userScrollTs = 0; // the user asked for this moment — let the window jump to it
  followPlayhead(view);
  updateOverlayData({ ...data, activeClip: segment.clip, activeStart: segment.startLabel, activeWho: segment.whoLabel });
  if (view.attachDebounce) {
    clearTimeout(view.attachDebounce);
    view.attachDebounce = null;
  }
  if (!settle || isLoaded(view, segment)) return attachNow(view, segment, seekS);
  showStill(view, segment, seekS);
  view.attachDebounce = window.setTimeout(() => {
    view.attachDebounce = null;
    attachNow(view, segment, seekS);
  }, TAP_SETTLE_MS);
}

/** Load one day's segments (+ timeline geometry); optionally auto-play the
 * newest clip — entering playback means "show me the most recent moment". */
export async function loadDay(view: LiveView, data: any, day: string, autoplayLatest: boolean) {
  view.playheadFrac = -1; // no clip playing until something is picked/auto-played
  view.loadedClip = ""; //   activeClip resets → the :if unmounts the <video>
  const base = {
    ...data, mode: "rec", selectedDay: day, recLoading: true,
    segments: [], marks: [], moments: [], activeClip: "", activeStart: "", activeWho: "",
  };
  updateOverlayData(base);
  const { start, end } = dayRange(day);
  const { segments, marks, moments } = decorateSegments(await fetchRecordingSegments(view.device.id, start, end), start);
  const next = { ...base, recLoading: false, segments, marks, moments };
  updateOverlayData(next);
  if (autoplayLatest && segments.length) playSegment(view, next, segments[segments.length - 1]);
  scheduleStrip(view, 0);
}

/** The clock button: swap the live stream for the newest day's footage. */
export async function openRecordings(view: LiveView, data: any) {
  stopLiveAudio(view); // leaving live view — release the HLS stream
  // Fresh entry — the :if rebuild reset the timeline DOM to its markup
  // defaults (zoom 1, "24 h", zoom-out disabled); match the state.
  view.zoom = 1;
  view.playheadFrac = -1;
  view.userScrollTs = 0;
  data = { ...data, audio: false };
  updateOverlayData({ ...data, mode: "rec", recLoading: true, recEmpty: false });
  const cameras = await fetchRecordingCameras();
  const days = cameras.find((camera) => camera.id === view.device.id)?.days || [];
  if (!days.length) {
    updateOverlayData({ ...data, mode: "rec", recLoading: false, recEmpty: true });
    return;
  }
  const dayChips = days.map((day) => ({ day, label: dayLabel(day) }));
  await loadDay(view, { ...data, dayChips, recEmpty: false }, days[0], true);
}

export function backToLive(view: LiveView, data: any) {
  view.loadedClip = ""; // mode flip unmounts the rec <video>
  updateOverlayData({ ...data, mode: "live", activeClip: "" });
}

/** Tap the 24h timeline → play the segment under that instant, seeked to it
 * (or the next recorded moment if the tap lands in a gap). */
export function seekTimeline(view: LiveView, data: any) {
  const tap = (window as any).event as MouseEvent | undefined;
  const bar = tap?.currentTarget as HTMLElement | null;
  if (!bar || !data.selectedDay) return;
  const frac = fractionAlong(tap!.clientX, bar.getBoundingClientRect());
  const time = dayRange(data.selectedDay).start + frac * DAY_SECONDS;
  const segments: DecoratedSegment[] = data.segments || [];
  const inside = segmentAt(segments, time);
  if (inside) return playSegment(view, data, inside, time - inside.start, true);
  const after = segments.find((segment) => segment.start > time);
  if (after) playSegment(view, data, after, 0, true);
}

/** Moment chip → jump straight into the clip at that instant. A chip is a
 * deliberate destination — attach immediately, no settle wait. */
export function jumpToMoment(view: LiveView, data: any, ts: number) {
  const segment = segmentAt(data.segments || [], ts);
  if (segment) playSegment(view, data, segment, Math.max(0, ts - segment.start));
}

/** Auto-advance: a finished clip flows into the next one — re-watching an
 * evening shouldn't take a tap every 5 minutes. */
export function playNext(view: LiveView, data: any) {
  const segments: DecoratedSegment[] = data.segments || [];
  const index = segments.findIndex((segment) => segment.clip === data.activeClip);
  if (index > -1 && index + 1 < segments.length) playSegment(view, data, segments[index + 1]);
}

/** The clip's metadata loaded. The #t= fragment normally lands the start position
 * already — only correct when it visibly didn't take (e.g. an edge browser). */
export function applyPendingSeek(view: LiveView) {
  const element = (window as any).event?.target as HTMLVideoElement | undefined;
  if (!element || view.pendingSeekS <= 0) return;
  if (Math.abs(element.currentTime - view.pendingSeekS) > 2) element.currentTime = view.pendingSeekS;
  view.pendingSeekS = 0;
}
