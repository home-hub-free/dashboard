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
const cap = (text: string) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
const pct = (amount: number) => `${Math.round(amount)}%`;
const signed = (amount: number) => `${amount > 0 ? "+" : amount < 0 ? "−" : ""}${Math.round(Math.abs(amount))}%`;
const time = (iso: string) => new Date(iso).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false });
const dayLabel = (date: string) => { const [, month, day] = date.split("-").map(Number); return `${day} ${MONTHS[month - 1]}`; };
const localDate = (iso: string) => { const date = new Date(iso); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; };

function heardWords(iso: string, now: Date): string {
  const date = new Date(iso);
  const sameDay = date.toDateString() === now.toDateString();
  return `${sameDay ? "" : `${dayLabel(localDate(iso))}, `}${time(iso)}`;
}

/** A wake interval as said: «10 min», «1 h», «2 h». */
function wakeWords(seconds: number): string {
  const min = Math.round(seconds / 60);
  return min >= 60 && min % 60 === 0 ? `${min / 60} h` : `${min} min`;
}

const WANT_WHY: Record<NonNullable<HubBatteryBoard["wantWhy"]>, string> = {
  running: "una regla usa sus lecturas y lo que controla está encendido",
  wired: "una regla usa sus lecturas",
  free: "ninguna regla usa sus lecturas",
};

/** What the hub asks of the board and why, and whether its cell keeps up. */
function wakeLine(board: HubBatteryBoard): string {
  if (!board.wantS || !board.wantWhy) return "";
  const asked = `Se le pide cada ${wakeWords(board.wantS)}: ${WANT_WHY[board.wantWhy]}.`;
  return board.wakeS && board.wakeS > board.wantS ? `${asked} Su pila alcanza para cada ${wakeWords(board.wakeS)}.` : asked;
}

const PILLS: Record<HubBatteryBoard["verdict"], [string, string]> = {
  short: ["Le falta sol", "bad"],
  silent: ["Sin señal", "bad"],
  watch: ["Vigilar", "warn"],
  ok: ["Alcanza", "good"],
  learning: ["Midiendo", "quiet"],
};

/** The one sentence a board's card says, in the family's words. */
export function sentence(board: HubBatteryBoard, now = new Date()): string {
  const first = board.avg;
  const full = board.months.reduce((total, month) => total + month.daysFull, 0);
  switch (board.verdict) {
    case "silent":
      return board.now ? `No se ha reportado desde ${heardWords(board.now.at, now)}: la pila puede estar bajo su límite o perdió la conexión.` : "No se ha reportado.";
    case "learning":
      return "Todavía midiendo. Un día cuenta desde antes del amanecer hasta después del anochecer, y luego su noche.";
    case "short":
      return `Su sol no alcanza: de día gana ${pct(first!.dayGainPct)} y de noche pierde ${pct(first!.nightDrainPct)}, le falta ${pct(Math.abs(first!.netPct))} al día. Necesita un lugar con más sol.`;
    case "watch":
      return `Un día midió corto: ganó ${pct(first!.dayGainPct)} de día y perdió ${pct(first!.nightDrainPct)} de noche. Un día nublado se ve igual; hay que ver más días.`;
    default:
      return full * 2 >= board.cycles
        ? `Termina lleno ${full} de ${board.cycles} días: le sobra sol.`
        : `De día gana ${pct(first!.dayGainPct)} y de noche pierde ${pct(first!.nightDrainPct)}: le alcanza.`;
  }
}

/** The last CHART_DAYS measured days: each day's sun (up when it added charge, down when it lost) and the night
 * after it (down). Heights are shares of the largest change drawn, so the bars compare within one board. */
export function bars(board: HubBatteryBoard): BarView[] {
  const nights = new Map((board.nights || []).map((night) => [localDate(night.from), night]));
  const days = (board.days || []).filter((day) => day.gainPct !== null || nights.has(day.date)).slice(-CHART_DAYS);
  const max = Math.max(1, ...days.flatMap((day) => [Math.abs(day.gainPct ?? 0), Math.abs(nights.get(day.date)?.drainPct ?? 0)]));
  const mark = (percent: number | null) => ({
    cls: percent === null || percent === 0 ? "none" : percent > 0 ? "up" : "down",
    // A share of half the plot: up marks grow from the middle line to the top, down marks to the bottom.
    style: { height: `${percent ? Math.max(2, Math.round((Math.abs(percent) / max) * 50)) : 0}%` },
  });
  return days.map((day) => {
    const night = nights.get(day.date);
    const drain = night ? -night.drainPct : null;
    const parts = [
      day.gainPct !== null ? `de día ${signed(day.gainPct)}` : "día sin medir",
      drain !== null ? `de noche ${signed(drain)}` : "noche sin medir",
    ];
    return {
      key: day.date, label: dayLabel(day.date), day: mark(day.gainPct), night: mark(drain),
      title: `${dayLabel(day.date)}: ${parts.join(" · ")}${day.endedFull ? " · terminó lleno" : ""}`,
    };
  });
}

function months(board: HubBatteryBoard): MonthView[] {
  return board.months.map((month) => {
    const [year, mo] = month.month.split("-").map(Number);
    return {
      key: month.month, label: `${cap(MONTHS[mo - 1])} ${year}`,
      day: signed(month.dayGainPct), night: signed(-month.nightDrainPct), net: signed(month.netPct),
      full: month.daysFull ? `${month.daysFull} de ${month.cycles}` : "—",
    };
  });
}

export function boardView(board: HubBatteryBoard, now = new Date()): BoardView {
  const [pill, tone] = PILLS[board.verdict];
  const first = board.avg;
  const stats = first
    ? [
        { key: "day", label: "De día", value: signed(first.dayGainPct) },
        { key: "night", label: "De noche", value: signed(-first.nightDrainPct) },
        { key: "net", label: "Al día", value: signed(first.netPct) },
        ...(board.daysWithoutSun !== null ? [{ key: "nosun", label: "Sin sol", value: board.daysWithoutSun >= 365 ? "más de un año" : `${Math.floor(board.daysWithoutSun)} días` }] : []),
      ]
    : [];
  const barList = bars(board);
  const monthList = months(board);
  return {
    key: board.board,
    room: board.zone ? cap(board.zone.replace(/[-_]/g, " ")) : "Sin cuarto",
    id: board.board,
    pill, tone,
    now: board.now ? pct(board.now.pct) : "—",
    icon: board.now ? batteryGlance({ battery: board.now.pct }).icon : "iconoir-battery-empty",
    heard: board.now ? `Última lectura ${heardWords(board.now.at, now)}${board.wakeS ? ` · despierta cada ${wakeWords(board.wakeS)}` : ""}` : "",
    wake: wakeLine(board),
    sentence: sentence(board, now),
    stats, hasStats: stats.length > 0,
    bars: barList, hasBars: barList.length > 0,
    months: monthList, hasMonths: monthList.length > 1,
  };
}
