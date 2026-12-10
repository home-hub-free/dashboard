import { AutoEffect } from "../../views/automations/automations.model";
import { Candidate } from "../../views/automations/discovery-review/discovery-review.model";
import { server, memoryServer, headers, authedFetch } from "./base";

/**
 * Thrown by `saveEffect` when the hub rejects a create as a structural duplicate of an
 * existing rule — 409 `{ok:false, duplicate:true, existingId}` (D2). Callers distinguish this from any other save failure so they can show "That
 * automation already exists" instead of a generic error toast;
 * `existingId` is the row id of the rule it collides with, or null if the response body
 * didn't carry one (defensive — the hub always sends it).
 */
export class DuplicateEffectError extends Error {
  existingId: number | null;
  constructor(existingId: number | null) {
    super("duplicate effect");
    this.name = "DuplicateEffectError";
    this.existingId = existingId;
  }
}

export async function saveEffect(effect: any) {
  const res = await authedFetch(server + "set-effect", {
    method: "POST",
    body: JSON.stringify({ effect }),
  });
  // A 409 is a distinct, expected outcome (D2 duplicate guard) — surfaced as its own error
  // type so callers can show the "already exists" toast instead of the generic failure one
  // (EFFECT_CREATION_REPAIR 3.1), rather than falling into the `!res.ok` branch below and
  // reading like any other server error.
  if (res.status === 409) {
    const data = await res.json().catch(() => ({}));
    throw new DuplicateEffectError(typeof data?.existingId === "number" ? data.existingId : null);
  }
  // authedFetch only special-cases 401 — a 4xx/5xx otherwise resolved like success,
  // leaving the caller's .then chain to run with nothing to catch (EFFECT_CREATION_REPAIR B11).
  if (!res.ok) throw new Error(`No se pudo guardar (${res.status})`);
  return res;
}

/** Replace one rule in place by its row id (hub /update-effect). Keeps the rule's id +
 *  list position; used by the single-arm edit flow. */
export function updateEffect(id: number, effect: any) {
  return authedFetch(server + "update-effect", {
    method: "POST",
    body: JSON.stringify({ id, effect }),
  }).then(async (res) => {
    // The hub answers an unknown id with HTTP 200 + {ok:false}: both are a failed update.
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) throw Object.assign(new Error(data?.error || "update failed"), { data });
    return data;
  });
}

/** Reversibly enable/disable one rule by its row id (hub /set-effect-enabled). */
export function setEffectEnabled(id: number, enabled: boolean) {
  return authedFetch(server + "set-effect-enabled", {
    method: "POST",
    body: JSON.stringify({ id, enabled }),
  }).then((res) => res.json());
}

/** Delete one rule by its row id (hub /delete-effect). */
export function deleteEffect(id: number) {
  return authedFetch(server + "delete-effect", {
    method: "POST",
    body: JSON.stringify({ id }),
  }).then((res) => res.json());
}

// ── Pattern Discovery candidate queue (memory-service, docs/DISCOVERY.md §3) ──────────────
// The dashboard review surface (§5 "two surfaces, two gates"): list pending candidates the miner
// found, then accept (→ create the effect on the hub) or decline (anti-fatigue). Accept/decline are
// recorded on memory-service; effect creation stays on the hub via saveEffect.

export function getCandidates(): Promise<{ ok: boolean; candidates: Candidate[] }> {
  return fetch(memoryServer + "memory/candidates").then((response) => response.json());
}

export function acceptCandidate(id: number): Promise<any> {
  return fetch(memoryServer + "memory/candidates/accept", {
    method: "POST",
    headers,
    body: JSON.stringify({ id }),
  }).then((response) => response.json());
}

export function declineCandidate(id: number): Promise<any> {
  return fetch(memoryServer + "memory/candidates/decline", {
    method: "POST",
    headers,
    body: JSON.stringify({ id }),
  }).then((response) => response.json());
}

export function saveEffects(effects: AutoEffect[]) {
  return authedFetch(server + "set-effects", {
    method: "POST",
    body: JSON.stringify({ effects }),
  });
}
