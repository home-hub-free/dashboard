import { server, authedFetch, headers } from "../../utils/server-handler";
import type { AgendaForm, AgendaItem, AgendaItemView, AgendaKind, AgendaLook, DayCell, Person, UpcomingGroup } from "./agenda.model";

/**
 * Agenda API client + the pure helpers the view renders from (month grid, day/upcoming lists,
 * form ⇄ request body). Pure functions take `today` so tests can pin the clock.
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

const pad = (amount: number) => String(amount).padStart(2, "0");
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

// ── form ⇄ body ───────────────────────────────────────────────────────────────────────────────

export function emptyForm(kind: AgendaKind, dateKeyStr: string, people: Person[], zones: string[], today: Date): AgendaForm {
  // Default time: the next full hour (or 9:00 for a day other than today).
  const isToday = dateKeyStr === dateKey(today);
  const hour = isToday ? Math.min(23, today.getHours() + 1) : 9;
  return {
    id: null,
    kind,
    title: "",
    date: dateKeyStr,
    time: `${pad(hour)}:00`,
    endTime: "",
    allDay: false,
    repeat: "none",
    weeklyDays: [parseKey(dateKeyStr).getDay()],
    every: 1,
    remind: "15",
    forPerson: "",
    zone: "",
    notes: "",
    people,
    zoneOptions: zoneChoices("", zones),
    saving: false,
    error: "",
  };
}

export function formFromItem(it: AgendaItem, people: Person[], zones: string[]): AgendaForm {
  const [date, time = ""] = it.start.split("T");
  let repeat = "none";
  let weeklyDays: number[] = [parseKey(date).getDay()];
  let every = 1;
  if (it.recurrence) {
    const [head, rest] = it.recurrence.split(":");
    const [freq, interval] = head.split("/");
    repeat = freq;
    if (Number(interval) > 1) every = Number(interval);
    if (freq === "weekly" && rest) weeklyDays = rest.split(",").map(Number);
  }
  const person = it.for_person ? people.find((person) => person.id === it.for_person || person.name.toLowerCase() === it.for_person!.toLowerCase()) : undefined;
  return {
    id: it.id,
    kind: lookOf(it) === "reminder" ? "reminder" : "event",
    title: it.title,
    date,
    time: it.all_day ? "09:00" : time.slice(0, 5),
    endTime: it.end && !it.all_day ? it.end.split("T")[1].slice(0, 5) : "",
    allDay: it.all_day,
    repeat,
    weeklyDays,
    every,
    remind: lookOf(it) === "event" ? (it.remind_min == null ? "none" : String(it.remind_min)) : "none",
    forPerson: person ? person.id : it.for_person ?? "",
    zone: it.zone ?? "",
    notes: it.notes ?? "",
    people,
    zoneOptions: zoneChoices(it.zone ?? "", zones),
    saving: false,
    error: "",
  };
}

/** <select> options with the current value FIRST (bindrjs can't drive :selected — UI-LIBRARY §14). */
export function zoneChoices(current: string, zones: string[]): Array<{ value: string; label: string }> {
  const all = [{ value: "", label: "Donde esté" }, ...zones.map((zone) => ({ value: zone, label: zone }))];
  const index = all.findIndex((option) => option.value === current);
  if (index > 0) all.unshift(...all.splice(index, 1));
  return all;
}

/** The ONE sentence stopping a save, or "" when the form is complete. Reads every field it may need
 *  before branching (DESIGN.md §7 — bindrjs records dependencies per evaluation). */
export function formHint(form: AgendaForm): string {
  const title = form.title.trim();
  const { date, time, endTime, allDay, kind, repeat, weeklyDays, forPerson } = form;
  if (!title) return kind === "reminder" ? "Escribe qué te debe recordar la casa." : "Ponle un título al evento.";
  if (!date) return "Elige una fecha.";
  if (!allDay && !time) return "Elige una hora.";
  if (kind === "reminder" && allDay && !forPerson) return "Elige para quién: la casa se lo dice cuando lo vea.";
  if (kind === "event" && !allDay && endTime && endTime <= time) return "El final tiene que ser después del inicio.";
  if (repeat === "weekly" && !weeklyDays.length) return "Elige al menos un día de la semana.";
  return "";
}

export function formToBody(form: AgendaForm): Record<string, any> {
  const title = form.title.trim();
  const allDay = (form.kind === "event" || form.kind === "reminder") && form.allDay;   // a reminder with no hour: said when its person is seen
  const head = form.every > 1 && form.repeat !== "weekdays" ? `${form.repeat}/${form.every}` : form.repeat;
  const recurrence =
    form.repeat === "none" ? null : form.repeat === "weekly" ? `${head}:${[...form.weeklyDays].sort().join(",")}` : head;
  return {
    kind: form.kind,
    title,
    message: title,
    start: allDay ? form.date : `${form.date}T${form.time}`,
    end: form.kind === "event" && !allDay && form.endTime ? `${form.date}T${form.endTime}` : null,
    all_day: allDay,
    recurrence,
    remind_min: form.kind === "event" ? (form.remind === "none" ? null : Number(form.remind)) : 0,
    for_person: form.forPerson || null,
    zone: form.zone || null,
    notes: form.notes.trim() || null,
  };
}
