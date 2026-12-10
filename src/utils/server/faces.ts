import { authHeaders, getToken } from "../auth";
import { visionServer } from "./base";

/** Enroll a face image for the signed-in member. The vision-service validates the
 * bearer token against the hub (`/auth/me`) and enrolls for THAT user — biometrics
 * stay on the box, the hub never holds them (§5.3). Returns the running sample count. */
export async function enrollFace(jpeg: Blob): Promise<{ samples: number }> {
  const token = getToken();
  const form = new FormData();
  form.append("image", jpeg, "face.jpg");
  const res = await fetch(visionServer + "faces/enroll", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: form,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.detail || data?.error || `No se pudo registrar el rostro (${res.status})`);
  }
  const data = await res.json();
  return { samples: Number(data?.samples ?? 0) };
}

/** Delete the signed-in member's face profile. */
export async function forgetFace(): Promise<void> {
  const token = getToken();
  const res = await fetch(visionServer + "faces/forget", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  if (!res.ok) throw new Error(`No se pudo olvidar el rostro (${res.status})`);
}

/** How many face samples the given user has enrolled (0 if none / service down). */
export async function getFaceSamples(userId: string): Promise<number> {
  try {
    const res = await fetch(visionServer + "faces/profiles");
    if (!res.ok) return 0;
    const data = await res.json();
    const mine = (data?.profiles || []).find((profile: any) => profile.user_id === userId);
    return mine ? Number(mine.samples) : 0;
  } catch {
    return 0;
  }
}

/** The served face image for a label (`users.id` member or `guest:N` cluster). */
export function faceThumbUrl(labelId: string): string {
  return visionServer + "faces/thumb/" + encodeURIComponent(labelId);
}

/** Every labelled person the cameras have seen — household + each default-id'd guest
 * cluster — with their face, so the admin can put names to faces (§6). `thumbUrl` is
 * null until a face has been captured for that label. */
export type Person = {
  id: string;
  label: string;
  name: string | null;
  class: "household" | "guest";
  sightings?: number;
  recurring?: boolean;
  named: boolean;
  has_thumb: boolean;
  thumbUrl: string | null;
};
export async function listPeople(): Promise<Person[]> {
  try {
    const res = await fetch(visionServer + "people");
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.people || []).map((person: any) => ({
      ...person,
      thumbUrl: person.has_thumb ? faceThumbUrl(person.id) : null,
    }));
  } catch {
    return [];
  }
}

/** One image folded into a household member's face profile (auto-heal or manual
 * promote) — the audit trail. `score` = how well it still matches the member (low =
 * a likely wrong auto-heal); `thumbUrl` is the captured face. */
export type MemberCluster = {
  guest_id: string;
  sightings: number;
  first_seen: string;
  last_seen: string;
  score: number | null;
  has_thumb: boolean;
  thumbUrl: string | null;
  /** Normalized [x,y,w,h] of THE face this cluster is about within its thumb (a
   * crop can hold several faces) — the full-image viewer rings it. null = unknown. */
  face_box: number[] | null;
  /** The detector looked and found no clear face in this capture. */
  no_face?: boolean;
};
export async function listMemberClusters(userId: string): Promise<MemberCluster[]> {
  try {
    const res = await fetch(visionServer + `faces/${encodeURIComponent(userId)}/clusters`);
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.clusters || []).map((cluster: any) => ({
      ...cluster,
      thumbUrl: cluster.has_thumb ? faceThumbUrl(cluster.guest_id) : null,
    }));
  } catch {
    return [];
  }
}

/** "That one wasn't me" — un-merge a wrongly auto-healed cluster from a member; it
 * stops matching them and returns to the review queue for a fresh decision. */
export async function detachCluster(guestId: string): Promise<void> {
  const res = await fetch(visionServer + `faces/clusters/${encodeURIComponent(guestId)}/detach`, {
    method: "POST",
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`No se pudo separar (${res.status})`);
}

/** Undo a mis-tapped review assign: detach the cluster WITHOUT branding the member
 * "not them" (an oops is not a rejection), so the card returns to review with its
 * suggestion intact. */
export async function undoPromote(guestId: string): Promise<void> {
  const res = await fetch(visionServer + `faces/clusters/${encodeURIComponent(guestId)}/detach`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ reject: false }),
  });
  if (!res.ok) throw new Error(`No se pudo deshacer (${res.status})`);
}

/** One archived photo from an identity's capture ledger — an INGREDIENT of their
 * face profile (the vision-service permanently archives the crop + exact embedding
 * behind every recognition decision). Deleting one removes it for good; a rebuild
 * then averages exactly what remains. */
export type FaceCapture = {
  id: number;
  ts: string;
  kind: string; // enroll | match | promoted | healed | cluster | ambiguous
  score: number | null;
  reinforced: boolean;
  imageUrl: string | null;
};
export async function listFaceCaptures(
  ownerId: string
): Promise<{ total: number; captures: FaceCapture[] }> {
  try {
    const res = await fetch(
      visionServer + `faces/${encodeURIComponent(ownerId)}/captures?limit=500`
    );
    if (!res.ok) return { total: 0, captures: [] };
    const data = await res.json();
    return {
      total: data?.total || 0,
      captures: (data?.captures || []).map((capture: any) => ({
        ...capture,
        imageUrl: capture.image ? visionServer + capture.image : null,
      })),
    };
  } catch {
    return { total: 0, captures: [] };
  }
}

/** Permanently delete one archived photo (ledger row + file). Admin-gated. */
export async function deleteFaceCapture(id: number): Promise<void> {
  const res = await fetch(visionServer + `faces/captures/${id}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!res.ok) throw new Error(`No se pudo eliminar la foto (${res.status})`);
}

/** "Re-do the soup": REPLACE a member's face profile with the plain mean of every
 * photo still archived for them — delete the wrong ones first, then rebuild.
 * Returns the new sample count. Admin-gated; 409 when nothing is archived yet. */
export async function rebuildFaceProfile(userId: string, name?: string): Promise<number> {
  const res = await fetch(visionServer + `faces/${encodeURIComponent(userId)}/rebuild`, {
    method: "POST",
    headers: { ...authHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify({ name: name || null }),
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    throw new Error(detail?.detail || `No se pudo reconstruir (${res.status})`);
  }
  return (await res.json())?.samples || 0;
}

/** A tunable recognition threshold (the auto-heal / match / suggest ladder). */
export type FaceThreshold = { key: string; value: number; default: number; overridden: boolean };
export async function getFaceThresholds(): Promise<FaceThreshold[]> {
  try {
    const res = await fetch(visionServer + "faces/thresholds");
    if (!res.ok) return [];
    const data = await res.json();
    return data?.thresholds || [];
  } catch {
    return [];
  }
}

/** Adjust thresholds live. Pass `null` for a key to clear its override (back to default). */
export async function setFaceThresholds(
  updates: Record<string, number | null>,
): Promise<FaceThreshold[]> {
  const res = await fetch(visionServer + "faces/thresholds", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ updates }),
  });
  if (!res.ok) throw new Error(`No se pudieron guardar los umbrales (${res.status})`);
  const data = await res.json();
  return data?.thresholds || [];
}
