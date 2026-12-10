import { authHeaders } from "../auth";
import { visionServer } from "./base";
import { faceThumbUrl } from "./faces";

/** Recurring unknown guests surfaced for review/naming (§4.3 / §6). */
export type Guest = { guest_id: string; name: string | null; sightings: number; last_seen: string; recurring: boolean; promoted_user_id: string | null };
export async function listGuests(recurringOnly = true): Promise<Guest[]> {
  try {
    const res = await fetch(visionServer + `guests?recurring=${recurringOnly ? 1 : 0}`);
    if (!res.ok) return [];
    const data = await res.json();
    return data?.guests || [];
  } catch {
    return [];
  }
}

/** Name a recurring guest without promoting them to a household member. */
export async function nameGuest(guestId: string, name: string): Promise<void> {
  const res = await fetch(visionServer + `guests/${encodeURIComponent(guestId)}/name`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error(`No se pudo nombrar al invitado (${res.status})`);
}

/** Promote a recurring guest into a named household member's face gallery. */
export async function promoteGuest(guestId: string, userId: string, name?: string): Promise<void> {
  const res = await fetch(visionServer + `guests/${encodeURIComponent(guestId)}/promote`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ user_id: userId, name }),
  });
  if (!res.ok) throw new Error(`No se pudo convertir al invitado en integrante (${res.status})`);
}

/** One card in the "Is this you?" face-review queue (vision `/people/review`).
 * Confidence-tiered: `suggested` set = the system thinks it's that member (the card
 * is addressed to them); null = nobody scored close enough, everyone reviews. The
 * definitely-them tier never surfaces — it auto-merges server-side (`healed`). */
export type ReviewCard = {
  guest_id: string;
  label: string;
  sightings: number;
  last_seen: string;
  tier: "suggest" | "unknown";
  /** Who the system thinks this is: a household member (card addressed to them
   * only) or a NAMED guest like "Abuela" (anyone can confirm). */
  suggested: { kind: "member" | "guest"; id: string; name: string | null; score: number } | null;
  /** Ranked one-tap candidates — the top matches even when nothing clears the
   * suggest bar, so "Who is this?" gets direct "It's <name>" buttons instead of
   * a dropdown dive. Same id space reviewAssign consumes (member id / guest:N).
   * Absent on an older vision-service → the card falls back to "It's me". */
  candidates?: { kind: "member" | "guest"; id: string; name: string | null; score: number }[];
  rejected_user_ids: string[];
  has_thumb: boolean;
  thumbUrl: string | null;
  /** Normalized [x,y,w,h] of THE face within the thumb (a crop can hold more
   * than one person) — the card rings it so there's no doubt who's being asked about. */
  face_box: number[] | null;
  /** The detector looked at this thumb and found NO face (blurry/cut-off
   * crop) — the card says so; the thumb self-replaces on the next sighting. */
  no_face?: boolean;
  /** A camera photo of a member, offered as one more photo of their face profile
   * (vision `kind: "profile_photo"`). Yes adds it; anything else means it is never
   * offered again. `guest_id` is then "capture:<id>", not a cluster. */
  kind?: "profile_photo";
  capture_id?: number;
};
/** Answer a profile-photo card: with the member it was offered for, the photo joins
 * their face profile; with null it is never offered again. */
export async function answerProfilePhoto(captureId: number, userId: string | null): Promise<boolean> {
  const res = await fetch(visionServer + `faces/captures/${captureId}/anchor`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ user_id: userId }),
  });
  if (!res.ok) throw new Error(`No se pudo guardar la respuesta (${res.status})`);
  return !!(await res.json())?.added;
}
export async function listFaceReview(): Promise<{ cards: ReviewCard[]; healed: number }> {
  try {
    const res = await fetch(visionServer + "people/review");
    if (!res.ok) return { cards: [], healed: 0 };
    const data = await res.json();
    const cards = (data?.queue || []).map((card: any) => ({
      ...card,
      thumbUrl: card.capture_id
        ? visionServer + `faces/captures/${card.capture_id}/image`
        : card.has_thumb ? faceThumbUrl(card.guest_id) : null,
    }));
    return { cards, healed: (data?.healed || []).length };
  } catch {
    return { cards: [], healed: 0 };
  }
}

/** "No, that's not me/them" — the cluster is never suggested to (or auto-merged
 * into) that member again; it falls to the next tier for review. */
export async function rejectFaceSuggestion(guestId: string, userId: string): Promise<void> {
  const res = await fetch(visionServer + `guests/${encodeURIComponent(guestId)}/reject`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ user_id: userId }),
  });
  if (!res.ok) throw new Error(`No se pudo guardar la respuesta (${res.status})`);
}

/** Fold a cluster into a NAMED guest ("yes, that's Abuela") — she keeps getting
 * recognised across angles/visits instead of respawning as a new "Person N". */
export async function mergeGuest(guestId: string, intoGuestId: string): Promise<void> {
  const res = await fetch(visionServer + `guests/${encodeURIComponent(guestId)}/merge`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ into: intoGuestId }),
  });
  if (!res.ok) throw new Error(`No se pudo combinar (${res.status})`);
}

/** Result of the review-queue triage (vision `POST /people/review/triage`). A
 * dry run judges each queued thumbnail against the pipeline's own identity gate
 * (no detectable face / too small / blurry / turned away / low confidence) for a
 * time budget per call and lists what it would discard; `complete` flips once
 * every card is judged, and only then does `apply` delete them server-side. */
export type ReviewTriage = {
  total: number;
  scanned: number;
  pending: number;
  unjudged: number;
  complete: boolean;
  kept: number;
  kept_recurring: number;
  discard: { guest_id: string; sightings: number; reason: string }[];
  reasons: Record<string, number>;
  applied: number;
};
export async function triageFaceReview(apply: boolean, budgetS = 15): Promise<ReviewTriage> {
  const res = await fetch(visionServer + "people/review/triage", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ apply, budget_s: budgetS }),
  });
  if (!res.ok) throw new Error(`No se pudo revisar la calidad de la foto (${res.status})`);
  return res.json();
}

/** Discard a guest cluster entirely (a stranger / not-a-face crop). */
export async function forgetGuest(guestId: string): Promise<void> {
  const res = await fetch(visionServer + `guests/${encodeURIComponent(guestId)}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`No se pudo descartar (${res.status})`);
}
