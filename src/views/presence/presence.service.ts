import { when, type HomeMember, type HomeNow, type PhoneGap, type PhoneRecord } from "../../utils/home";
import type { DayView, MemberView, SegView } from "./presence.model";

/** The pure view builder for «Presencia»: the hub's reading (`GET /home`) and each phone's record (`/home/record`). */
export const RANGES: [number, string][] = [[7, "7 días"], [14, "14 días"]];

const DAY_MS = 86_400_000;
const WEEKDAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

/** A length of time as said: «40 s», «3 min», «2 h 10 min». */
export function span(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

const kind = (g: PhoneGap, awayAfterS: number) => (g.seenInside ? "wrong" : g.seconds >= awayAfterS ? "out" : "blip");
const KIND_WORDS: Record<string, string> = { out: "fuera", wrong: "callado estando en casa", blip: "tardó en contestar" };

/** Each of the last `days` days as a 24 h track with that phone's silences on it. */
export function dayTracks(gaps: PhoneGap[], days: number, awayAfterS: number, now = new Date()): DayView[] {
  const out: DayView[] = [];
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const from = midnight.getTime() - i * DAY_MS, to = from + DAY_MS;
    const d = new Date(from);
    const segs: SegView[] = [];
    gaps.forEach((g, n) => {
      const a = Math.max(Date.parse(g.from), from), b = Math.min(g.to ? Date.parse(g.to) : now.getTime(), to);
      if (b <= a) return;
      const k = kind(g, awayAfterS);
      segs.push({
        key: `${n}-${i}`, cls: k,
        style: { left: `${((a - from) / DAY_MS) * 100}%`, width: `${Math.max(((b - a) / DAY_MS) * 100, 0.6)}%` },
        title: `${when(g.from, now)} · ${span(g.seconds)} · ${KIND_WORDS[k]}`,
      });
    });
    out.push({ key: String(from), label: i === 0 ? "hoy" : `${WEEKDAYS[d.getDay()]} ${d.getDate()}`, segs });
  }
  return out;
}

const PILLS: Record<HomeMember["where"], [string, string]> = {
  home: ["En casa", "good"], away: ["Fuera", "out"], unknown: ["Sin datos", "quiet"],
};

/** The one sentence a member's card says: whether the wait before «fuera» holds for this phone. */
export function sentence(rec: PhoneRecord | undefined, awayAfterS: number, days: number): string {
  if (!rec) return "Sin teléfono vinculado: la casa solo sabe de esta persona cuando una cámara o su voz la nombra.";
  const wait = span(awayAfterS);
  if (rec.wrongAways > 0)
    return `En ${days} días su teléfono se quedó callado ${rec.wrongAways === 1 ? "una vez" : `${rec.wrongAways} veces`} mientras la casa veía a esta persona adentro: solo con el teléfono habría contado que salió.`;
  if (!rec.blips && !rec.outs) return `En ${days} días su teléfono contestó siempre.`;
  const tight = rec.longestBlipS >= awayAfterS * 0.7;
  const slow = rec.blips
    ? `tardó en contestar ${rec.blips === 1 ? "una vez" : `${rec.blips} veces`}, lo más ${span(rec.longestBlipS)}`
    : "nunca tardó en contestar";
  return `En ${days} días su teléfono ${slow}. ${tight ? `La espera de ${wait} antes de contar que salió queda justa.` : `La espera de ${wait} antes de contar que salió alcanza.`}`;
}

export function memberView(m: HomeMember, rec: PhoneRecord | undefined, awayAfterS: number, days: number, now = new Date()): MemberView {
  const [pill, tone] = m.phone?.repair ? ["Vuelve a vincular", "bad"] : PILLS[m.where];
  const stats = rec
    ? [
        { key: "blips", label: "Tardó en contestar", value: String(rec.blips) },
        { key: "longest", label: "Lo más que tardó", value: rec.blips ? span(rec.longestBlipS) : "—" },
        { key: "outs", label: "Salidas", value: String(rec.outs - rec.wrongAways) },
        { key: "wrong", label: "Callado estando en casa", value: String(rec.wrongAways) },
      ]
    : [];
  const days_ = rec ? dayTracks(rec.gaps, Math.min(days, 14), awayAfterS, now) : [];
  return {
    key: m.id, name: m.name, pill: m.where === "away" && !m.phone?.repair ? `Fuera desde ${when(m.since, now)}` : pill, tone,
    phone: m.phone ? `${m.phone.label || "Teléfono"} vinculado el ${when(m.phone.pairedAt, now)}${m.phone.lastAnswer ? ` · contestó ${when(m.phone.lastAnswer, now)}` : ""}` : "",
    sentence: sentence(rec, awayAfterS, days),
    stats, hasStats: stats.length > 0, days: days_, hasDays: days_.length > 0,
  };
}

/** The house's own line: occupied, empty or not known, and who stays. */
export function houseView(home: HomeNow, now = new Date()): { house: string; tone: string; say: string } {
  const since = home.since ? ` desde ${when(home.since, now)}` : "";
  if (home.house === "empty") return { house: "Casa sola", tone: "out", say: `Todos los teléfonos están fuera y ningún cuarto ve a nadie${since}.` };
  if (home.house === "occupied")
    return { house: "Hay alguien en casa", tone: "good", say: home.stays ? `Se queda ${home.stays.who || "alguien"}: la casa cuenta como ocupada hasta que vuelva alguien de la familia.` : `Así${since}.` };
  return { house: "Sin datos", tone: "quiet", say: "Ningún teléfono está vinculado todavía: la casa no puede saber cuándo se queda sola." };
}
