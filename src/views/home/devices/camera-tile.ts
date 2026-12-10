/** What a camera tile says: who is in view, and whether the camera is making frames and detecting on them. */
import { VisionCameraStatus, ZoneOccupant } from "../../../utils/server-handler";

/** The camera tile's "who is here" headline (§6) — the high-value surface. Names the
 * household members present, counts guests, falls back to a neutral count for unknown
 * people, and "Empty" when no one's there.
 *
 * SMART_FACE_ID honesty: a household member whose identity is only ASSUMED (still person
 * held by position across a track dropout, not a live face read) renders HEDGED ("David?").
 * And a `guest` only counts as a guest when its confidence clears GUEST_CONF_FLOOR — a
 * sub-floor guest is a weak/noisy read, folded into the neutral count instead of asserting
 * "1 guest" (the over-count this whole feature exists to stop). */
const GUEST_CONF_FLOOR = 0.45;

export function summariseOccupants(occ: ZoneOccupant[] | undefined): string {
  if (!occ || occ.length === 0) return "Nadie a la vista";
  const names = occ
    .filter((occupant) => occupant.class === "household" && occupant.name)
    .map((occupant) => (occupant.assumed ? `${occupant.name}?` : (occupant.name as string)));
  // A guest is only counted as one when it's a confident read; weaker guest reads fold
  // into the neutral bucket rather than over-asserting a distinct visitor.
  const guests = occ.filter((occupant) => occupant.class === "guest" && occupant.confidence >= GUEST_CONF_FLOOR).length;
  const unknown = occ.filter(
    (occupant) => occupant.class === "unknown" || (occupant.class === "guest" && occupant.confidence < GUEST_CONF_FLOOR),
  ).length;
  const parts: string[] = [];
  if (names.length) parts.push(names.join(", "));
  if (guests) parts.push(`${guests} invitado${guests === 1 ? "" : "s"}`);
  if (unknown && !names.length && !guests) parts.push(`${unknown} ${unknown === 1 ? "persona" : "personas"}`);
  else if (unknown) parts.push(`${unknown} más`);
  return parts.join(" + ") || `${occ.length} ${occ.length === 1 ? "persona" : "personas"}`;
}

/** Camera tile health badge — answers the two questions at a glance: is the camera
 * making frames (blobs), and is the box actually detecting on them? Traffic-light:
 *   green  "live · detecting/ID on" — frames fresh AND a real perception backend
 *   amber  "live · no detection"    — frames fresh but detector is the null stub
 *   amber  "stalled"                — worker present but frames went stale
 *   red    "offline" / "no worker"  — no frames / vision-service has no worker
 * The tooltip carries the raw counters (frames_seen, frame age, backend names). */
export function summariseCamHealth(
  st: VisionCameraStatus | undefined,
): { text: string; state: "ok" | "warn" | "down" | "priv"; title: string } {
  if (!st) {
    // Resident-facing word, not infra jargon; the tooltip keeps the real cause.
    return { text: "Sin conexión", state: "down", title: "El servicio de visión no tiene esta cámara (no está en su lista o no tiene dirección de video)" };
  }
  if (st.privacy) {
    return { text: "Privacidad", state: "priv", title: "Privacidad: esta cámara no se transmite, no se graba y no se analiza" };
  }
  const title =
    `cuadros: ${st.frames_seen} · último cuadro: hace ${st.last_frame_age_s ?? "—"} s · ` +
    `detector: ${st.detector} · caras: ${st.face} · grabación: ${st.rec_mode}`;
  const fresh = st.connected && st.last_frame_age_s !== null && st.last_frame_age_s < 5;
  if (!st.connected || st.last_frame_age_s === null) return { text: "Sin conexión", state: "down", title };
  if (!fresh) return { text: "Detenida", state: "warn", title };
  if (st.detector === "null") return { text: "En vivo · sin detección", state: "warn", title };
  return { text: st.face === "null" ? "En vivo · detectando" : "En vivo · reconoce caras", state: "ok", title };
}

/** Display name for a camera that exists only in the vision roster (static RTSP
 * fleet — no hub device row carrying a user-set name): its zone, capitalized. */
export function camDisplayName(status: VisionCameraStatus): string {
  const zone = (status.zone || "").trim();
  if (zone && zone !== "_") return zone.charAt(0).toUpperCase() + zone.slice(1);
  return status.id;
}
