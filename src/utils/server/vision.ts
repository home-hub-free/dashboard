import { visionServer } from "./base";

/** The annotated MJPEG live-view URL for a camera (boxes + names when a perception
 * backend is on). The dashboard `<img>`/`<video>` points HERE, never at the cam. */
export function visionStreamUrl(camId: string): string {
  return `${visionServer}stream/${encodeURIComponent(camId)}`;
}

/** Live HLS (main RTSP stream tee'd by the recorder — full quality WITH the mic's
 * audio track). Only recording cameras (`records`) have one. A few seconds behind
 * the MJPEG relay: this is the "sound on" view, not the reflex view. */
export function visionHlsUrl(camId: string): string {
  return `${visionServer}hls/${encodeURIComponent(camId)}/live.m3u8`;
}

/** Per-zone occupancy/identity snapshot — "who is in which room" (§7 pull surface).
 *  Read verbatim from the vision-service `/occupancy` snapshot, so keys are snake_case.
 *  `assumed`/`pending_left` are the SMART_FACE_ID hedges: `assumed` = a still person whose
 *  track dropped, held by position (name shown hedged, "David?"); `pending_left` = a
 *  mid-dropout ghost. Both optional/additive — absent from older producers. */
export type ZoneOccupant = { track: string; id: string | null; name: string | null; class: string; confidence: number; since: number; assumed?: boolean; pending_left?: boolean };

/** Per-camera worker health from the vision-service (`/occupancy.cameras[]`). Answers
 * "is the cam making frames vs detecting presence": `frames_seen`/`connected` = blobs
 * flowing; `detector`/`face` === "null" = the no-ML stub (relay/record only, no
 * detection). The same snapshot also carries the zone occupancy, so one poll feeds both
 * the "who is here" headline and the tile health badge. */
export type VisionCameraStatus = {
  id: string; zone: string; ip: string; connected: boolean;
  frames_seen: number; last_frame_age_s: number | null;
  detector: string; face: string; rec_mode: string;
  /** Whether this camera archives footage (IP cams with an RTSP main stream). Only
   * recording cams get a Recordings review entry point; face-ID desk/entrance cams don't. */
  records?: boolean;
  /** ONVIF capability summary (cached probe) — null until probed / not an ONVIF cam.
   * Drives which camera controls the tile draws (fixed cams get no D-pad). */
  onvif?: { ptz: boolean; imaging: boolean; events: boolean } | null;
  /** Live in-camera motion event subscription state (CAMERA_ONVIF_CONTROL_PLAN §3). */
  events_attached?: boolean;
  motion_active?: boolean | null;
  /** Privacy mode — the worker isn't pulling from this camera at all (no live view,
   * no recording, no perception). Toggled via the hub `/camera/:id/privacy` proxy. */
  privacy?: boolean;
};

/** One pull of the vision world-model: zone occupancy + per-camera worker health.
 * Returns null on a transient failure — never an empty result, which would read as "no
 * cameras" and tear down every vision-only tile for one blip; the poller keeps its last state. */
export async function fetchVisionState(): Promise<{
  zones: Record<string, ZoneOccupant[]>;
  cameras: VisionCameraStatus[];
} | null> {
  try {
    const res = await fetch(visionServer + "occupancy");
    if (!res.ok) return null;
    const data = await res.json();
    return { zones: data?.zones || {}, cameras: data?.cameras || [] };
  } catch {
    return null;
  }
}

/** Whether the vision-service is up + routed (gates the Face-ID control + WHO overlay,
 * exactly like speakerAvailable gates Voice ID). VITE_VISION_ENABLED=false hard-disables. */
export async function visionAvailable(): Promise<boolean> {
  if ((import.meta as any).env?.VITE_VISION_ENABLED === "false") return false;
  try {
    const res = await fetch(visionServer + "health");
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));
    return !!data?.ok;
  } catch {
    return false;
  }
}
