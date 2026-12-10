import { server, headers, authedFetch } from "./base";

// ── camera control (hub /camera/:id proxy → the vision-service ONVIF seam) ────
// All CONTROL goes through the hub (auth + audit boundary, CAMERA_ONVIF_CONTROL_PLAN
// §2) — never straight to the vision-service, and never to the camera itself.

export type CameraPreset = { token: string; name: string; x: number | null; y: number | null };
export type CameraImaging = {
  brightness?: number; saturation?: number; contrast?: number; sharpness?: number;
  /** Day/night/IR — only present when the camera exposes IrCutFilter (MC200 fw doesn't). */
  ir_cut?: string;
};
export type CameraControls = {
  cam_id: string;
  zone?: string;
  /** null = not an ONVIF camera (e.g. ESP32-CAM) — no controls to draw. */
  onvif: { ptz: boolean; imaging: boolean; events: boolean } | null;
  reachable: boolean;
  status?: { x: number | null; y: number | null; move_status: string | null };
  presets?: CameraPreset[];
  imaging?: CameraImaging;
};

/** One-shot control summary for the camera tile (capabilities + presets + imaging). */
export async function fetchCameraControls(camId: string): Promise<CameraControls | null> {
  try {
    const res = await fetch(server + `camera/${encodeURIComponent(camId)}/controls`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function cameraPost(camId: string, path: string, body: unknown): Promise<any | null> {
  try {
    const res = await authedFetch(server + `camera/${encodeURIComponent(camId)}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** Timed PTZ nudge (auto-stopped service-side; velocities in the -1..1 ONVIF space). */
export function cameraPtzMove(camId: string, vx: number, vy: number, ttlMs = 400) {
  return cameraPost(camId, "/ptz/move", { vx, vy, ttl_ms: ttlMs });
}

export function cameraPtzGoto(camId: string, token: string) {
  return cameraPost(camId, "/ptz/goto", { token });
}

/** Save the camera's CURRENT aim as a named view; resolves to the new preset token. */
export function cameraSavePreset(camId: string, name: string) {
  return cameraPost(camId, "/ptz/preset", { name });
}

export async function cameraDeletePreset(camId: string, token: string): Promise<boolean> {
  try {
    const res = await authedFetch(
      server + `camera/${encodeURIComponent(camId)}/ptz/preset/${encodeURIComponent(token)}`,
      { method: "DELETE", headers },
    );
    return res.ok;
  } catch {
    return false;
  }
}

/** Partial imaging write (brightness/saturation/contrast/sharpness 0-100, ir_cut). */
export function cameraSetImaging(camId: string, imaging: CameraImaging) {
  return cameraPost(camId, "/imaging", imaging);
}

/** Privacy mode toggle — stop (or resume) ALL watching of this camera: live view,
 * recording and perception end at the vision-service worker. Authenticated + audited
 * through the hub proxy like every other camera control; resolves to
 * `{ privacy: boolean }` on success, null on failure. */
export function cameraSetPrivacy(camId: string, on: boolean) {
  return cameraPost(camId, "/privacy", { on });
}
