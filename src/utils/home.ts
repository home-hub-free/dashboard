import { server, authedFetch } from "./server-handler";

/** Who is home, as the hub reads it (`GET /home`, server/src/home/): each member's phone on the Wi-Fi, confirmed by the
 * cameras and voices. `unknown` = no phone paired and nothing names them. */
export type Where = "home" | "away" | "unknown";
export type HomeMember = {
  id: string; name: string; where: Where; since: string; returnedAt?: string;
  phone: { label: string; pairedAt: string; lastAnswer: string | null; repair: boolean } | null;
};
export type HomeNow = {
  house: "occupied" | "empty" | "unknown"; since: string | null;
  stays: { who: string; since: string } | null; awayAfterS: number; members: HomeMember[];
};
/** One stretch a paired phone did not answer. `seenInside`: its person was named in the house during it. */
export type PhoneGap = { from: string; to: string | null; seconds: number; seenInside: boolean };
export type PhoneRecord = {
  user: string; name: string; label: string; pairedAt: string; lastAnswer: string | null;
  blips: number; longestBlipS: number; outs: number; wrongAways: number; gaps: PhoneGap[];
};

/** The reading, or null while the hub is not watching. */
export async function fetchHome(): Promise<HomeNow | null> {
  const res = await authedFetch(`${server}home`);
  if (!res.ok) throw new Error(`home failed (${res.status})`);
  return (await res.json())?.home ?? null;
}

/** Pair the phone this page is open on as the signed-in member's. The hub's own words on a refusal. */
export async function pairPhone(): Promise<HomeNow | null> {
  const res = await authedFetch(`${server}home/phone`, { method: "POST" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || "No se pudo vincular el teléfono.");
  return body?.home ?? null;
}

export async function unpairPhone(): Promise<HomeNow | null> {
  const res = await authedFetch(`${server}home/phone`, { method: "DELETE" });
  if (!res.ok) throw new Error("No se pudo desvincular el teléfono.");
  return (await res.json())?.home ?? null;
}

/** The owner's: each paired phone's silences over the last days. */
export async function fetchHomeRecord(days: number): Promise<{ awayAfterS: number; phones: PhoneRecord[] }> {
  const res = await authedFetch(`${server}home/record?days=${days}`);
  if (!res.ok) throw new Error(`home record failed (${res.status})`);
  const body = await res.json();
  return { awayAfterS: Number(body?.awayAfterS) || 600, phones: Array.isArray(body?.phones) ? body.phones : [] };
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** «10:42» today, «8 dic, 10:42» any other day. */
export function when(iso: string, now = new Date()): string {
  const d = new Date(iso);
  return d.toDateString() === now.toDateString() ? clock(iso) : `${d.getDate()} ${MONTHS[d.getMonth()]}, ${clock(iso)}`;
}

/** A member's reading as a chip: «En casa», «Fuera desde las 14:10»; nothing when the house cannot tell. */
export function whereChip(m: HomeMember | undefined, now = new Date()): { label: string; cls: string } {
  if (!m || m.where === "unknown") return { label: "", cls: "" };
  return m.where === "home" ? { label: "En casa", cls: "pill-success" } : { label: `Fuera desde ${when(m.since, now)}`, cls: "pill-outline" };
}

/** Is this page open on a phone? Only a phone is offered the pairing. */
export const onPhone = () => /iPhone|Android/.test(navigator.userAgent);
