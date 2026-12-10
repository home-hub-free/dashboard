import { server, authedFetch, headers } from "../../utils/server-handler";
import type { AgendaItem, AgendaItemView, AgendaLook, DayCell, Person, UpcomingGroup } from "./agenda.model";

/**
 * Agenda API client + the pure helpers the view renders from (month grid, day/upcoming lists).
 * Pure functions take `today` so tests can pin the clock.
 */

// ── API ────────────────────────────────────────────────────────────────────────────────────────

export async function fetchAgenda(from: string, to: string): Promise<AgendaItem[]> {
  const res = await fetch(`${server}agenda?from=${from}&to=${to}`, { headers });
  if (!res.ok) throw new Error(`agenda failed (${res.status})`);
  const body = await res.json();
  return Array.isArray(body?.items) ? body.items : [];
}

async function mutate(method: string, path: string, body?: any): Promise<any> {
  const res = await authedFetch(server + path, { method, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // This message reaches the overlay / a toast; the hub's own text is English (COPY.md).
    console.warn(`${method} ${path} failed (${res.status})`, data?.error);
    throw new Error(method === "DELETE" ? "No se pudo eliminar" : "No se pudo guardar");
  }
  return data;
}

export const createAgendaItem = (body: Record<string, any>) => mutate("POST", "agenda", body);
export const updateAgendaItem = (id: string, body: Record<string, any>) => mutate("PATCH", `agenda/${encodeURIComponent(id)}`, body);
export const deleteAgendaItem = (id: string) => mutate("DELETE", `agenda/${encodeURIComponent(id)}`);

// ── dates ──────────────────────────────────────────────────────────────────────────────────────

export const pad = (amount: number) => String(amount).padStart(2, "0");
export const dateKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DOWS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
const DOWS_LONG = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
export const DOW_LABELS = DOWS;

export function parseKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

export function monthLabel(year: number, month: number): string {
  const monthName = MONTHS[month];
  return `${monthName[0].toUpperCase()}${monthName.slice(1)} ${year}`;
}

/** The fetch window that covers a month grid (6 rows): first grid Monday → last grid Sunday. */
export function gridRange(year: number, month: number): { from: string; to: string } {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7; // Monday-first
  const start = new Date(year, month, 1 - lead);
  const end = new Date(start);
  end.setDate(start.getDate() + 41);
  return { from: dateKey(start), to: dateKey(end) };
}

/** "Hoy", "Mañana", "Ayer", or "Martes 20 de octubre". */
export function dayLabel(key: string, today: Date): string {
  const date = parseKey(key);
  const diff = Math.round((date.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  if (diff === 0) return "Hoy";
  if (diff === 1) return "Mañana";
  if (diff === -1) return "Ayer";
  const dow = DOWS_LONG[date.getDay()];
  return `${dow[0].toUpperCase()}${dow.slice(1)} ${date.getDate()} de ${MONTHS[date.getMonth()]}`;
}

/** 12h clock with minutes only when needed ("9:30", "17:05"): local time read off the ISO. */
export function timeLabel(start: string): string {
  if (!start.includes("T")) return "";
  const [hour, minute] = start.split("T")[1].split(":");
  return `${Number(hour)}:${minute}`;
}

/** A reminder is said at its start in its own words (old `reminder` rows, and events stored from one since
 *  2026-12-04); an entry with device writes changes them, in silence. */
export function lookOf(it: AgendaItem): AgendaLook {
  if (it.action?.length) return "device";
  if (it.kind === "reminder" || (it.remind_min === 0 && it.message)) return "reminder";
  return "event";
}

export function remindLabel(min: number | null | undefined, look: AgendaLook): string {
  if (look !== "event" || min == null) return "";
  if (min === 0) return "al empezar";
  if (min < 60) return `${min} min antes`;
  if (min === 60) return "1 h antes";
  if (min < 1440) return `${Math.round(min / 60)} h antes`;
  return min === 1440 ? "1 día antes" : `${Math.round(min / 1440)} días antes`;
}

/** The repeat chip, in Spanish, from the hub's `recurrence` key (`daily|weekdays|weekly[:d,d]|monthly|
 *  yearly`, an interval after a slash: `monthly/3`, `weekly/2:1,3`; 0 = Sunday). The hub's own
 *  `recurrence_label` is only the fallback for a key this build does not know. */
export function recurrenceLabel(recurrence: string | null, fallback = ""): string {
  if (!recurrence) return "";
  const [head, rest] = recurrence.split(":");
  const [freq, interval] = head.split("/");
  const every = Number(interval) > 1 ? Number(interval) : 0;
  if (freq === "daily") return every ? `cada ${every} días` : "diario";
  if (freq === "weekdays") return "entre semana";
  if (freq === "monthly") return every ? `cada ${every} meses` : "cada mes";
  if (freq === "yearly") return every ? `cada ${every} años` : "cada año";
  if (freq === "weekly") {
    const days = (rest || "").split(",").filter(Boolean).map(Number).filter((day) => day >= 0 && day <= 6);
    if (every) return `cada ${every} semanas`;
    if (!days.length) return "cada semana";
    // Monday-first, like the grid.
    const names = days.sort((first, second) => ((first + 6) % 7) - ((second + 6) % 7)).map((day) => DOWS_LONG[day]);
    const last = names.pop()!;
    if (!names.length) return `cada ${last}`;
    return `cada ${names.join(", ")} ${/^(i|hi)/.test(last) ? "e" : "y"} ${last}`;
  }
  return fallback;
}

// ── view decoration ───────────────────────────────────────────────────────────────────────────

export function whoLabel(forPerson: string | null, people: Person[]): string {
  if (!forPerson) return "Todos";
  const hit = people.find((person) => person.id === forPerson || person.name.toLowerCase() === forPerson.toLowerCase());
  return hit ? hit.name : forPerson;
}

export function decorate(items: AgendaItem[], people: Person[]): AgendaItemView[] {
  // Chronological, all-day first within a day (the hub sorts too; don't depend on it).
  const sorted = [...items].sort((first, second) => first.start.localeCompare(second.start) || first.title.localeCompare(second.title));
  return sorted.map((it) => {
    const look = lookOf(it);
    return {
    ...it,
    key: `${it.id}@${it.start}`,
    look,
    dateKey: it.start.slice(0, 10),
    recurrence_label: recurrenceLabel(it.recurrence, it.recurrence_label),
    timeLabel: it.all_day ? (look === "reminder" && it.for_person ? "Cuando te vea" : "Todo el día") : timeLabel(it.start),
    endLabel: it.end && !it.all_day ? timeLabel(it.end) : "",
    whoLabel: whoLabel(it.for_person, people),
    remindLabel: remindLabel(it.remind_min, look),
    };
  });
}

/** 42 Monday-first cells for the month, with per-day counts. */
export function buildCells(year: number, month: number, items: AgendaItemView[], selectedKey: string, today: Date): DayCell[] {
  const { from } = gridRange(year, month);
  const start = parseKey(from);
  const todayKey = dateKey(today);
  const byDay = new Map<string, AgendaItemView[]>();
  for (const it of items) {
    const list = byDay.get(it.dateKey) ?? [];
    list.push(it);
    byDay.set(it.dateKey, list);
  }
  const cells: DayCell[] = [];
  for (let index = 0; index < 42; index++) {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const key = dateKey(date);
    const list = byDay.get(key) ?? [];
    cells.push({
      key,
      day: date.getDate(),
      inMonth: date.getMonth() === month,
      today: key === todayKey,
      selected: key === selectedKey,
      count: list.length,
      events: list.filter((item) => item.look !== "reminder").length,
      reminders: list.filter((item) => item.look === "reminder").length,
    });
  }
  return cells;
}

export function itemsOn(items: AgendaItemView[], key: string): AgendaItemView[] {
  return items.filter((it) => it.dateKey === key);
}

/** The next `days` days from today (exclusive of the selected day when it's today), grouped. */
export function upcomingGroups(items: AgendaItemView[], today: Date, days = 7, skipKey = ""): UpcomingGroup[] {
  const todayKey = dateKey(today);
  const end = new Date(today);
  end.setDate(end.getDate() + days);
  const endKey = dateKey(end);
  const groups = new Map<string, AgendaItemView[]>();
  for (const it of items) {
    if (it.dateKey < todayKey || it.dateKey > endKey || it.dateKey === skipKey) continue;
    if (it.dateKey === todayKey && it.past) continue;
    const list = groups.get(it.dateKey) ?? [];
    list.push(it);
    groups.set(it.dateKey, list);
  }
  return Array.from(groups.keys()).sort().map((key) => ({ key, label: dayLabel(key, today), items: groups.get(key)! }));
}
