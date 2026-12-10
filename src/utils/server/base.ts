import { authHeaders, handleUnauthorized } from "../auth";

// Hub (Express) base URL. SAME-ORIGIN relative path behind nginx (`/api/` → :8088)
// so dashboard↔hub fetches AND the Socket.IO stream ride the page's (https) secure
// context — no CORS, no mixed content. That secure context is the prerequisite for the
// browser mic (getUserMedia). Overridable via VITE_SERVER_URL to talk to a hub directly;
// the `npm run dev` Vite proxy maps `/api` → the box, so the relative default also works
// in dev (see vite.config.js).
export const server =
  (import.meta as any).env?.VITE_SERVER_URL || "/api/";

// memory-service base URL — the Pattern Discovery candidate queue lives here (:8120),
// separate from the hub. Same-origin behind nginx (`/memory/` → :8120), so it rides the
// page's secure context too (no mixed content). nginx — not the hub — does the routing,
// so the hub still never touches the memory path (CLAUDE.md "hub never touches
// memory-service"). Overridable via VITE_MEMORY_URL.
export const memoryServer =
  (import.meta as any).env?.VITE_MEMORY_URL || "/memory/";

// tts-service sits behind the same nginx as the dashboard, so the default is a SAME-ORIGIN relative path (/tts/).
// Overridable for local dev.
export const ttsServer =
  (import.meta as any).env?.VITE_TTS_URL || "/tts/";
// Speaker-ID (voiceprint) service — enrollment for the Household voice-ID control.
// Same-origin behind nginx like the other voice services; overridable for dev.
export const speakerServer =
  (import.meta as any).env?.VITE_SPEAKER_URL || "/speaker/";
// vision-service (camera perception) — the camera live view + occupancy world-model +
// Face-ID enrollment all come from here (NOT the hub, NOT the camera directly — the
// vision-service is the single consumer of each cam stream, CAMERA_VISION_PLAN §3.2).
// Same-origin behind nginx (`/vision/` → :8130); overridable for dev.
export const visionServer =
  (import.meta as any).env?.VITE_VISION_URL || "/vision/";

export const headers = {
  Accept: "application/json",
  "Content-Type": "application/json",
};

/**
 * fetch wrapper for authed (mutation) calls: injects the bearer token and, on a
 * 401, clears the stale session and bounces back to the login gate. Use this for
 * every hub write so identity is attached and expiry is handled in one place.
 */
export async function authedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, { ...init, headers: { ...authHeaders(), ...(init.headers || {}) } });
  if (res.status === 401) {
    handleUnauthorized();
    throw new Error("Tu sesión terminó. Inicia sesión de nuevo.");
  }
  return res;
}

export function getEndPointData(endpoint: string) {
  return fetch(server + endpoint, {
    method: "GET",
  }).then((res) => {
    // Reject on a 4xx/5xx so callers' .catch fires (never parse an error body as data).
    if (!res.ok) throw new Error(`No se pudo cargar ${endpoint} (${res.status})`);
    return res.json();
  });
}
