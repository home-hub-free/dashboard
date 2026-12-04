import { server, authedFetch } from "../../utils/server-handler";
import type { HubProfile, HubWay, ProfileView, WayView } from "./profiles.model";

/** Profiles API client (`/profiles` on the hub: the owner gets every card, any other member their own) + the pure
 * view builder. The cards are kept by the listen service (nlu/profiles.py); nothing reads them to change what
 * Catalina does. */

export async function fetchProfiles(): Promise<{ profiles: HubProfile[]; need: number }> {
  const res = await authedFetch(`${server}profiles`);
  if (!res.ok) throw new Error(`profiles failed (${res.status})`);
  const body = await res.json();
  return { profiles: Array.isArray(body?.profiles) ? body.profiles : [], need: Number(body?.need) || 3 };
}

const MONTH_NAMES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export async function forgetNoted(kind: string, id: number): Promise<void> {
  const res = await authedFetch(`${server}profiles/forget`, { method: "POST", body: JSON.stringify({ kind, id }) });
  if (!res.ok) throw new Error("No se pudo quitar");
}

/** Each way as the family reads it: the question, and its two sides (left, right) by the hub's word for them. */
const WAYS: Record<string, { ask: string; left: [string, string]; right: [string, string] }> = {
  respuesta: { ask: "Cuando hace algo", left: ["corta", "Contesta corto"], right: ["completa", "Dice qué hizo"] },
  confirmar: { ask: "Antes de hacer algo", left: ["directo", "Lo hace sin preguntar"], right: ["preguntar", "Pregunta primero"] },
  detalle: { ask: "Cuando le preguntan algo", left: ["dato", "Solo el dato"], right: ["explicado", "Con explicación"] },
};
const PARTS: Record<string, string> = { mañana: "por la mañana", tarde: "por la tarde", noche: "por la noche", madrugada: "de madrugada" };
const LINES: Record<string, string> = { si: "sí", gracias: "gracias", no: "no", no_ahora: "ahorita no", despues: "después", sin_sentido: "no venía al caso" };

const times = (n: number) => (n === 1 ? "1 vez" : `${n} veces`);
const day = (ts: number) => new Date(ts * 1000).toLocaleDateString("es-MX", { day: "numeric", month: "short" });

function wayView(w: HubWay, need: number): WayView {
  const d = WAYS[w.key];
  const l = w.count?.[d.left[0]] || 0, r = w.count?.[d.right[0]] || 0;
  const side = w.side === d.left[0] ? "left" : w.side === d.right[0] ? "right" : "open";
  const label = side === "left" ? d.left[1] : side === "right" ? d.right[1] : "";
  const state = side === "open"
    ? (l + r ? `Como siempre · faltan señales (${Math.max(l, r)} de ${need})` : "Como siempre")
    : w.why === "dicho" ? `${label} · lo pidió` : `${label} · visto ${times(side === "left" ? l : r)}`;
  return { key: w.key, ask: d.ask, left: d.left[1], right: d.right[1], pos: `pos-${side}`, cls: side === "open" ? "open" : "settled", state, leftN: l ? times(l) : "", rightN: r ? times(r) : "" };
}

export function buildProfiles(profiles: HubProfile[], need: number): ProfileView[] {
  return profiles.map((p) => {
    const ways = (p.ways || []).filter((w) => WAYS[w.key]);
    const facts: string[] = [];
    if (p.talks) {
      facts.push(p.spoken && p.typed ? `${p.spoken} habladas · ${p.typed} escritas` : p.spoken ? "Siempre hablado" : "Siempre escrito");
      if (p.words) facts.push(`Frases de ${Math.round(p.words)} ${Math.round(p.words) === 1 ? "palabra" : "palabras"}`);
      const top = Object.entries(p.hours || {}).sort((a, b) => b[1] - a[1])[0];
      if (top && top[1] > 0 && PARTS[top[0]]) facts.push(`Más ${PARTS[top[0]]}`);
      const took = Object.entries(p.lines || {}).filter(([k, n]) => LINES[k] && n).map(([k, n]) => `${LINES[k]} ${n}`);
      if (took.length) facts.push(`Catalina habló sola: ${took.join(" · ")}`);
    }
    const notes = ways.flatMap((w) => (w.seen || []).map((s) => {
      const d = WAYS[w.key];
      return { id: s.id, ts: s.ts, about: s.side === d.left[0] ? d.left[1] : d.right[1], how: s.said ? "Lo pidió" : "Se vio", when: day(s.ts), note: s.note };
    })).sort((a, b) => b.ts - a.ts).map(({ ts, ...n }) => n);
    const names = (p.names || []).map((n) => ({ id: n.id, dice: n.dice, es: n.es, times: n.n > 1 ? times(n.n) : "" }));
    return {
      id: p.id,
      name: p.name,
      talksLabel: p.talks === 0 ? "Sin pláticas todavía" : p.talks === 1 ? "1 plática" : `${p.talks} pláticas`,
      none: p.talks === 0,
      facts,
      ways: ways.map((w) => wayView(w, need)),
      notes,
      hasNotes: notes.length > 0,
      names,
      hasNames: names.length > 0,
      birthday: p.birthday ? `${p.birthday.day} de ${MONTH_NAMES[p.birthday.month - 1]}${p.birthday.year ? ` de ${p.birthday.year}` : ""}` : "",
      birthdayId: p.birthday?.id ?? 0,
      hasBirthday: !!p.birthday,
    };
  });
}
