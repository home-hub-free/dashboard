/**
 * Fullscreen live lightbox — the camera tile's tap target. A snapshot of the
 * decorated tile's display fields (stream, who, health, PTZ caps) rendered
 * edge-to-edge; padding 0/0 drives the sheet to the full viewport.
 *
 * PLAYBACK rides inside it (`mode: "live" | "rec"`): the clock button swaps the
 * live stream for a <video> over the archived clips, with day chips + a 24h
 * timeline (segments as spans, identity events as dots — tap to jump). While in
 * rec mode the live <img> is REMOVED, so the MJPEG connection drops.
 *
 * What the lightbox keeps outside its bind data, and why, is in live.state.ts.
 */
import { openOverlay, updateOverlayData } from "../../../../components/overlay-modal/overlay-modal";
import { cameraPtzGoto, cameraPtzMove, cameraSetPrivacy } from "../../../../utils/server-handler";
import { getGlobalPosition } from "../../../../utils/utils.service";
import CameraLiveView from "../../overlay-views/camera-live.template.html?raw";
import { Device } from "../devices.model";
import { renderStrip } from "./filmstrip";
import { stopLiveAudio, toggleAudio } from "./live-audio";
import { clearTimers, LiveView, newLiveView, oops } from "./live.state";
import { applyPendingSeek, backToLive, jumpToMoment, loadDay, openRecordings, playNext, seekTimeline } from "./playback";
import { DecoratedSegment, RecordingMoment, TimelineMark } from "./recordings";
import { hideBubble, hoverTimeline, timelineScrolled, trackPlayhead, zoomStep, zoomWheel } from "./timeline";

/** One tap = one short auto-stopped move — the arrows can never leave the camera
 * moving. Shared by the tile D-pad and the lightbox D-pad. */
export const CAM_NUDGE_SPEED = 0.5;
export const CAM_NUDGE_MS = 400;

/** Hour ruler — ticks live INSIDE the scrolling track so they pan with it; CSS
 * (keyed on [data-zoom]) decides which granularity shows (h6 = 00/06/12/18/24,
 * h2 = other even hours, h1 = the rest). Static data. */
function hourTicks() {
  return Array.from({ length: 25 }, (_, hour) => ({
    label: String(hour).padStart(2, "0"),
    cls: hour % 6 === 0 ? "h6" : hour % 2 === 0 ? "h2" : "h1",
    style: {
      left: `${((hour / 24) * 100).toFixed(3)}%`,
      transform: hour === 0 ? "translateX(0)" : hour === 24 ? "translateX(-100%)" : "translateX(-50%)",
    },
  }));
}

function liveData(device: Device) {
  return {
    id: device.id,
    name: device.name,
    streamUrl: device.streamUrl || "",
    who: device.who || "",
    camHealth: device.camHealth || "",
    camHealthClass: device.camHealthClass || "",
    ptz: !!device.ptz,
    presets: device.presets || [],
    records: !!device.records,
    privacy: !!device.privacy,
    // Live sound (records-cams only): true = the HLS main-stream view (with
    // the mic) replaces the silent MJPEG relay.
    audio: false,
    // ── playback state (mode "rec") ──────────────────────────────────────
    mode: "live",
    dayChips: [] as { day: string; label: string }[],
    selectedDay: "",
    segments: [] as DecoratedSegment[],
    marks: [] as TimelineMark[],
    moments: [] as RecordingMoment[],
    hourTicks: hourTicks(),
    activeClip: "",
    activeStart: "",
    activeWho: "",
    recLoading: false,
    recEmpty: false,
  };
}

async function nudge(data: any, dx: number, dy: number) {
  const ok = await cameraPtzMove(data.id, dx * CAM_NUDGE_SPEED, dy * CAM_NUDGE_SPEED, CAM_NUDGE_MS);
  if (!ok) oops("No se pudo mover la cámara");
}

async function gotoPreset(data: any, token: string) {
  if (!(await cameraPtzGoto(data.id, token))) oops("No se pudo ir a esa vista");
}

/** Privacy switch, mirrored from the tile: optimistic flip here AND on the
 * shared device object (same reference the tile renders), reverted on failure.
 * The health pill follows along (the poll that normally feeds it is 15s away). */
async function togglePrivacy(view: LiveView, data: any) {
  const { device } = view;
  const next = !data.privacy;
  if (next) stopLiveAudio(view); // going dark stops the sound stream too
  const paint = (on: boolean) => {
    device.privacy = on;
    device.privacyClass = on ? "cam-priv--on" : "cam-priv--off";
    updateOverlayData({
      ...data,
      audio: false,
      privacy: on,
      camHealth: on ? "Privacidad" : device.camHealth || "",
      camHealthClass: on ? "cam-health--priv" : device.camHealthClass || "",
    });
  };
  paint(next);
  if (!(await cameraSetPrivacy(device.id, next))) {
    paint(!next);
    oops(next ? "No se pudo activar la privacidad" : "No se pudo reanudar la cámara");
  }
}

/** The template's actions, by the names it calls them. */
function liveActions(view: LiveView) {
  return {
    nudge,
    goto: gotoPreset,
    audio: (data: any) => toggleAudio(view, data),
    recordings: (data: any) => openRecordings(view, data),
    backToLive: (data: any) => backToLive(view, data),
    pickDay: async (data: any, day: string) => {
      if (day !== data.selectedDay) await loadDay(view, data, day, false);
    },
    seekTimeline: (data: any) => seekTimeline(view, data),
    zoomIn: () => zoomStep(view, 1),
    zoomOut: () => zoomStep(view, -1),
    zoomWheel: () => zoomWheel(view),
    tlScrolled: () => timelineScrolled(view),
    tlHover: (data: any) => hoverTimeline(view, data),
    tlHoverEnd: () => hideBubble(),
    jumpMoment: (data: any, ts: number) => jumpToMoment(view, data, ts),
    clipEnded: (data: any) => playNext(view, data),
    applySeek: () => applyPendingSeek(view),
    onTime: (data: any) => trackPlayhead(view, data),
    privacy: (data: any) => togglePrivacy(view, data),
  };
}

export function openCameraLive(event: any, device: Device) {
  const view = newLiveView(device);
  view.redrawStrip = () => renderStrip(view);
  openOverlay({
    template: CameraLiveView,
    data: liveData(device),
    actions: liveActions(view),
    // Every close path (✕, backdrop) must release the HLS stream — a destroyed
    // overlay can't, and hls.js would keep fetching segments forever. The pending
    // timers die with the overlay too.
    onClose: () => {
      stopLiveAudio(view);
      clearTimers(view);
    },
    startRect: getGlobalPosition(event.target),
    padding: { x: 0, y: 0 },
  });
}
