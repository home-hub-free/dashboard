import type { AgendaForm, AgendaItem, AgendaKind, Person } from "./agenda.model";
import { dateKey, lookOf, pad, parseKey } from "./agenda.service";

/** The create/edit overlay's form ⇄ the hub's request body. Pure functions take `today` so tests can pin the clock. */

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
