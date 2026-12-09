import { server, authedFetch } from "../../utils/server-handler";
import type { BarView, BoardView, HubBatteryBoard, MonthView } from "./batteries.model";
import { batteryGlance } from "../../utils/battery";

/** Battery report client (`/battery-report` on the hub) + the pure view builder for «Baterías». */
export async function fetchBatteryReport(days: number): Promise<HubBatteryBoard[]> {
  const res = await authedFetch(`${server}battery-report?days=${days}&detail=1`);
  if (!res.ok) throw new Error(`battery-report failed (${res.status})`);
  const body = await res.json();
  return Array.isArray(body?.boards) ? body.boards : [];
}

export const RANGES: [number, string][] = [[7, "7 días"], [30, "30 días"], [365, "1 año"]];

/** How many days the chart draws, whatever the range (the months table covers the rest). */
const CHART_DAYS = 14;
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const pct = (n: number) => `${Math.round(n)}%`;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.round(Math.abs(n))}%`;
const time = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });
const dayLabel = (date: string) => { const [, m, d] = date.split("-").map(Number); return `${d} ${MONTHS[m - 1]}`; };
const localDate = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function heardWords(iso: string, now: Date): string {
  const d = new Date(iso);
  const sameDay = d.toDateString() === now.toDateString();
  return `${sameDay ? "" : `${dayLabel(localDate(iso))}, `}${time(iso)}`;
}

/** A wake interval as said: «10 min», «1 h», «2 h». */
function wakeWords(s: number): string {
  const min = Math.round(s / 60);
  return min >= 60 && min % 60 === 0 ? `${min / 60} h` : `${min} min`;
}

const WANT_WHY: Record<NonNullable<HubBatteryBoard["wantWhy"]>, string> = {
  running: "una regla usa sus lecturas y lo que controla está encendido",
  wired: "una regla usa sus lecturas",
  free: "ninguna regla usa sus lecturas",
};

/** What the hub asks of the board and why, and whether its cell keeps up. */
function wakeLine(b: HubBatteryBoard): string {
  if (!b.wantS || !b.wantWhy) return "";
  const asked = `Se le pide cada ${wakeWords(b.wantS)}: ${WANT_WHY[b.wantWhy]}.`;
  return b.wakeS && b.wakeS > b.wantS ? `${asked} Su pila alcanza para cada ${wakeWords(b.wakeS)}.` : asked;
}

const PILLS: Record<HubBatteryBoard["verdict"], [string, string]> = {
  short: ["Le falta sol", "bad"],
  silent: ["Sin señal", "bad"],
  watch: ["Vigilar", "warn"],
  ok: ["Alcanza", "good"],
  learning: ["Midiendo", "quiet"],
};

/** The one sentence a board's card says, in the family's words. */
export function sentence(b: HubBatteryBoard, now = new Date()): string {
  const a = b.avg;
  const full = b.months.reduce((n, m) => n + m.daysFull, 0);
  switch (b.verdict) {
    case "silent":
      return b.now ? `No se ha reportado desde ${heardWords(b.now.at, now)}: la pila puede estar bajo su límite o perdió la conexión.` : "No se ha reportado.";
    case "learning":
      return "Todavía midiendo. Un día cuenta desde antes del amanecer hasta después del anochecer, y luego su noche.";
    case "short":
      return `Su sol no alcanza: de día gana ${pct(a!.dayGainPct)} y de noche pierde ${pct(a!.nightDrainPct)}, le falta ${pct(Math.abs(a!.netPct))} al día. Necesita un lugar con más sol.`;
    case "watch":
      return `Un día midió corto: ganó ${pct(a!.dayGainPct)} de día y perdió ${pct(a!.nightDrainPct)} de noche. Un día nublado se ve igual; hay que ver más días.`;
    default:
      return full * 2 >= b.cycles
        ? `Termina lleno ${full} de ${b.cycles} días: le sobra sol.`
        : `De día gana ${pct(a!.dayGainPct)} y de noche pierde ${pct(a!.nightDrainPct)}: le alcanza.`;
  }
}

/** The last CHART_DAYS measured days: each day's sun (up when it added charge, down when it lost) and the night
 * after it (down). Heights are shares of the largest change drawn, so the bars compare within one board. */
export function bars(b: HubBatteryBoard): BarView[] {
  const nights = new Map((b.nights || []).map((n) => [localDate(n.from), n]));
  const days = (b.days || []).filter((d) => d.gainPct !== null || nights.has(d.date)).slice(-CHART_DAYS);
  const max = Math.max(1, ...days.flatMap((d) => [Math.abs(d.gainPct ?? 0), Math.abs(nights.get(d.date)?.drainPct ?? 0)]));
  const mark = (n: number | null) => ({
    cls: n === null || n === 0 ? "none" : n > 0 ? "up" : "down",
    // A share of half the plot: up marks grow from the middle line to the top, down marks to the bottom.
    style: { height: `${n ? Math.max(2, Math.round((Math.abs(n) / max) * 50)) : 0}%` },
  });
  return days.map((d) => {
    const night = nights.get(d.date);
    const drain = night ? -night.drainPct : null;
    const parts = [
      d.gainPct !== null ? `de día ${signed(d.gainPct)}` : "día sin medir",
      drain !== null ? `de noche ${signed(drain)}` : "noche sin medir",
    ];
    return {
      key: d.date, label: dayLabel(d.date), day: mark(d.gainPct), night: mark(drain),
      title: `${dayLabel(d.date)}: ${parts.join(" · ")}${d.endedFull ? " · terminó lleno" : ""}`,
    };
  });
}

function months(b: HubBatteryBoard): MonthView[] {
  return b.months.map((m) => {
    const [y, mo] = m.month.split("-").map(Number);
    return {
      key: m.month, label: `${cap(MONTHS[mo - 1])} ${y}`,
      day: signed(m.dayGainPct), night: signed(-m.nightDrainPct), net: signed(m.netPct),
      full: m.daysFull ? `${m.daysFull} de ${m.cycles}` : "—",
    };
  });
}

export function boardView(b: HubBatteryBoard, now = new Date()): BoardView {
  const [pill, tone] = PILLS[b.verdict];
  const a = b.avg;
  const stats = a
    ? [
        { key: "day", label: "De día", value: signed(a.dayGainPct) },
        { key: "night", label: "De noche", value: signed(-a.nightDrainPct) },
        { key: "net", label: "Al día", value: signed(a.netPct) },
        ...(b.daysWithoutSun !== null ? [{ key: "nosun", label: "Sin sol", value: b.daysWithoutSun >= 365 ? "más de un año" : `${Math.floor(b.daysWithoutSun)} días` }] : []),
      ]
    : [];
  const barList = bars(b);
  const monthList = months(b);
  return {
    key: b.board,
    room: b.zone ? cap(b.zone.replace(/[-_]/g, " ")) : "Sin cuarto",
    id: b.board,
    pill, tone,
    now: b.now ? pct(b.now.pct) : "—",
    icon: b.now ? batteryGlance({ battery: b.now.pct }).icon : "iconoir-battery-empty",
    heard: b.now ? `Última lectura ${heardWords(b.now.at, now)}${b.wakeS ? ` · despierta cada ${wakeWords(b.wakeS)}` : ""}` : "",
    wake: wakeLine(b),
    sentence: sentence(b, now),
    stats, hasStats: stats.length > 0,
    bars: barList, hasBars: barList.length > 0,
    months: monthList, hasMonths: monthList.length > 1,
  };
}
