import { Device } from "../../home/devices/devices.model";
import { Sensor } from "../../home/sensors/sensors.model";
import { ArmCondition, Effect, SetAction, Trigger } from "../automations.model";
import { deviceChannels } from "../../home/devices/channels";

// ---------------------------------------------------------------------------
// Rule sentences (COPY.md «Rutinas as sentences»). Every rule reads as one sentence a
// person could say, TRIGGER FIRST: «Cuando no hay nadie en la cocina, apagar la luz
// Cocina.» A multi-arm rule (first match wins) renders the trigger once and each arm on
// its own short line. All generators here are pure: (devices, sensors, rule) -> string.
// `html: true` bolds device names + values and may emit <br> (the list and the staged-arm
// rows render through innerHTML); `html: false` is plain text for `${}` interpolation.
// ---------------------------------------------------------------------------

export type SentenceData = { devices: Device[]; sensors: Sensor[] };

type Kind = { art: string; noun: string; fem: boolean };

/** What a device IS, said out loud — used to tell a device apart from a sensor/room/device
 *  of the same name («la luz Cocina»). Categories outside this table get no article. */
const KIND: Record<string, Kind> = {
  light: { art: "la", noun: "luz", fem: true },
  "dimmable-light": { art: "la", noun: "luz", fem: true },
  "voice-satellite": { art: "la", noun: "bocina", fem: true },
  "evap-cooler": { art: "el", noun: "aire", fem: false },
  blinds: { art: "la", noun: "persiana", fem: true },
  door: { art: "la", noun: "puerta", fem: true },
  camera: { art: "la", noun: "cámara", fem: true },
};

/** Short Spanish kind for pickers and identity chips ("Cocina · cuarto cocina (bocina)"). */
const CATEGORY_LABEL: Record<string, string> = {
  light: "luz",
  "dimmable-light": "luz regulable",
  blinds: "persiana",
  door: "puerta",
  "evap-cooler": "aire",
  "presence-relay": "relevador",
  "voice-satellite": "bocina",
  camera: "cámara",
  printer: "impresora",
  motion: "sensor de movimiento",
  presence: "sensor de presencia",
  "temp/humidity": "sensor de temperatura",
};
export const categoryLabel = (cat: string | undefined): string => (cat ? CATEGORY_LABEL[cat] || cat : "");

/** Known channel keys as nouns: [article, noun]. A key outside the table falls back to the
 *  label the device itself declares. */
const CHANNEL_NOUN: Record<string, [string, string]> = {
  brightness: ["el", "brillo"],
  position: ["la", "posición"],
  fan: ["el", "ventilador"],
  water: ["la", "bomba de agua"],
  target: ["la", "temperatura deseada"],
  noise: ["los", "sonidos para dormir"],
  volume: ["el", "volumen"],
  mic: ["el", "micrófono"],
  relay: ["el", "relevador"],
  temperature: ["la", "temperatura"],
  humidity: ["la", "humedad"],
};

/** Capitalized channel name for a form control ("Ventilador"), or "" when the key is not a
 *  known one (the caller keeps the device's own declared label). */
export function channelName(key: string): string {
  const noun = CHANNEL_NOUN[key];
  return noun ? cap(noun[1]) : "";
}

/** Rooms whose article we know. Anything else is said as written, without an article. */
const ROOM_ARTICLE: Record<string, string> = {
  cocina: "la", sala: "la", oficina: "la", recámara: "la", recamara: "la", entrada: "la",
  cochera: "la", lavandería: "la", lavanderia: "la", terraza: "la", azotea: "la", bodega: "la",
  baño: "el", comedor: "el", pasillo: "el", cuarto: "el", patio: "el", garage: "el", garaje: "el",
  estudio: "el", jardín: "el", jardin: "el", taller: "el", sótano: "el", sotano: "el",
  clóset: "el", closet: "el", balcón: "el", balcon: "el",
};

const DAY_PLURAL = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];

const cap = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
const norm = (text: string | undefined): string => (text || "").trim().toLowerCase();
const esc = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A name or value, bold + escaped in html mode, as-is in plain mode. */
const strong = (text: string, html: boolean): string => (html ? `<strong>${esc(text)}</strong>` : text);
/** «de» + a phrase, contracting «de el» → «del». */
const de = (phrase: string): string => (phrase.startsWith("el ") ? `del ${phrase.slice(3)}` : `de ${phrase}`);
/** "a, b y c" */
function listEs(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;
}

/** «la cocina» for a room we know the article of; the name as written otherwise. */
export function placeText(name: string): string {
  const clean = (name || "").trim();
  const first = norm(clean).split(/\s+/)[0];
  const art = ROOM_ARTICLE[first];
  return art ? `${art} ${clean.charAt(0).toLowerCase()}${clean.slice(1)}` : clean;
}

/** Where a sensor is: its room, or (no room) its own name. */
export function sensorPlace(sensor: Sensor | undefined): string {
  if (!sensor) return "un sensor que ya no existe";
  return placeText((sensor.zone || "").trim() || sensor.name);
}

/** The device as a noun phrase. Says the kind («la luz Cocina») only when the bare name
 *  would be ambiguous: a sensor, a room or another device carries the same name. */
export function deviceText(data: SentenceData, nodeId: string, html: boolean): string {
  const device = data.devices.find((device) => device.id === nodeId);
  if (!device) return "un dispositivo que ya no existe";
  const name = norm(device.name);
  const clash =
    data.sensors.some((sensor) => norm(sensor.name) === name || norm(sensor.zone) === name) ||
    data.devices.some((other) => norm(other.zone) === name || (other.id !== device.id && norm(other.name) === name));
  const kind = KIND[device.deviceCategory];
  const bold = strong(device.name, html);
  return clash && kind ? `${kind.art} ${kind.noun} ${bold}` : bold;
}

function isPresenceLike(sensor: Sensor | undefined, channel: string): boolean {
  if (channel === "presence") return true;
  const type = sensor?.sensorType || sensor?.deviceCategory;
  return type === "motion" || type === "presence";
}

/** A sensor reading's quantity + unit for a numeric channel. */
function quantity(sensor: Sensor | undefined, channel: string): { what: string; unit: string } {
  const place = sensorPlace(sensor);
  if (channel === "temperature") return { what: `la temperatura en ${place}`, unit: "°" };
  if (channel === "humidity") return { what: `la humedad en ${place}`, unit: "%" };
  const declared = sensor?.channels?.find((spec) => spec.key === channel);
  const unit = declared?.unit || sensor?.unit || "";
  const label = declared?.label || (channel && channel !== "value" && channel !== "sensor" ? channel : "");
  const name = sensor?.name || "un sensor que ya no existe";
  return { what: label ? `${label} de ${name}` : name, unit: unit === "C" ? "°" : unit === "%" ? "%" : unit ? ` ${unit}` : "" };
}

type SensorCond = Extract<ArmCondition, { kind: "sensor" }>;

/** The hub's who-is-home sensors («Ana en casa», «Alguien en casa»: server/src/home/) in words: a member coming and
 *  going, or the house left alone. Null for any other sensor. */
function homeText(sensor: Sensor | undefined, value: boolean, edge: boolean): string | null {
  if (sensor?.sensorType !== "home") return null;
  if (sensor.id === "home-anyone") {
    if (edge) return value ? "alguien llega a la casa" : "la casa se queda sola";
    return value ? "hay alguien en la casa" : "la casa está sola";
  }
  const who = sensor.name.replace(/ en casa$/, "");
  if (edge) return value ? `${who} llega a la casa` : `${who} sale de la casa`;
  return value ? `${who} está en la casa` : `${who} no está en la casa`;
}

/** A sensor predicate. `edge` = it is what starts the rule («sube de 28°»); otherwise it is
 *  a standing condition on an action («está arriba de 28°»). */
function sensorCondText(data: SentenceData, condition: SensorCond, edge: boolean, html: boolean): string {
  const sensor = data.sensors.find((sensor) => sensor.id === condition.nodeId);
  if (typeof condition.value === "boolean") {
    const home = homeText(sensor, condition.value, edge);
    if (home) return home;
    if (isPresenceLike(sensor, condition.channel)) {
      return condition.value ? `hay alguien en ${sensorPlace(sensor)}` : `no hay nadie en ${sensorPlace(sensor)}`;
    }
    const name = sensor?.name || "un sensor que ya no existe";
    if (edge) return `${name} ${condition.value ? "se enciende" : "se apaga"}`;
    return `${name} ${condition.value ? "está encendido" : "está apagado"}`;
  }
  const measure = quantity(sensor, condition.channel);
  const value = strong(`${condition.value}${measure.unit}`, html);
  const verb = edge
    ? condition.op === "gt" ? "sube de" : condition.op === "lt" ? "baja de" : "llega a"
    : condition.op === "gt" ? "está arriba de" : condition.op === "lt" ? "está abajo de" : "es de";
  return `${measure.what} ${verb} ${value}`;
}

/** A sensor trigger with no predicate of its own: it fires on every change. */
function bareTriggerText(data: SentenceData, trigger: Extract<Trigger, { source: "sensor" }>): string {
  const sensor = data.sensors.find((sensor) => sensor.id === trigger.nodeId);
  if (sensor?.sensorType === "home") return sensor.id === "home-anyone" ? "la casa se queda sola o alguien llega" : `${sensor.name.replace(/ en casa$/, "")} llega o sale`;
  if (isPresenceLike(sensor, trigger.channel)) return `alguien entra o sale ${de(sensorPlace(sensor))}`;
  if (trigger.channel === "temperature" || trigger.channel === "humidity") return `cambia ${quantity(sensor, trigger.channel).what}`;
  return `cambia ${sensor?.name || "un sensor que ya no existe"}`;
}

function parseTime(time: string): { h: number; m: string } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec((time || "").trim());
  return match ? { h: Number(match[1]), m: match[2] } : null;
}

/** «A las 7:00» (24 h, no leading zero) — the moment a time rule fires. */
export function timeTriggerText(at: string): string {
  if (at === "sunrise") return "Al amanecer";
  if (at === "sunset") return "Al atardecer";
  const parsed = parseTime(at);
  if (!parsed) return `A las ${at}`;
  return `${parsed.h === 1 ? "A la" : "A las"} ${parsed.h}:${parsed.m}`;
}

/** «las 10:00» / «la 01:30» — a clock time inside a guard. */
function clock(time: string): string {
  const parsed = parseTime(time);
  return `${parsed && parsed.h === 1 ? "la" : "las"} ${time}`;
}

/** One guard on an action: «de 06:00 a 10:00», «entre semana», «si hay alguien en la sala». */
export function guardText(data: SentenceData, condition: ArmCondition, html = true): string {
  switch (condition.kind) {
    case "time":
      if (condition.op === "between") return condition.to ? `de ${condition.from} a ${condition.to}` : `después de ${clock(condition.from)}`;
      return condition.op === "before" ? `antes de ${clock(condition.from)}` : `después de ${clock(condition.from)}`;
    case "dow": {
      const days = [...new Set(condition.days.map(Number))].sort((first, second) => first - second);
      const key = days.join(",");
      if (key === "1,2,3,4,5") return "entre semana";
      if (key === "0,6") return "en fin de semana";
      if (days.length === 7) return "todos los días";
      // Monday first, Sunday last — the order the week is said in.
      const ordered = [...days.filter((day) => day !== 0), ...days.filter((day) => day === 0)];
      return `los ${listEs(ordered.map((day) => DAY_PLURAL[day] ?? String(day)))}`;
    }
    case "sensor":
      return `si ${sensorCondText(data, condition, false, html)}`;
    case "state": {
      const device = data.devices.find((device) => device.id === condition.nodeId);
      const ref = deviceText(data, condition.nodeId, html);
      const noun = CHANNEL_NOUN[condition.channel];
      const subject = noun ? `${noun[0]} ${noun[1]} ${de(ref)}` : ref;
      if (typeof condition.value === "boolean") {
        const fem = noun ? noun[0] === "la" : !!(device && KIND[device.deviceCategory]?.fem);
        const plural = noun?.[0] === "los";
        const word = condition.value ? "encendid" : "apagad";
        return `si ${subject} ${plural ? "están" : "está"} ${word}${fem ? "a" : "o"}${plural ? "s" : ""}`;
      }
      const unit = channelUnit(device, condition.channel);
      const verb = condition.op === "gt" ? "está arriba de" : condition.op === "lt" ? "está abajo de" : "está en";
      return `si ${subject} ${verb} ${strong(`${condition.value}${unit}`, html)}`;
    }
  }
}

function channelUnit(device: Device | undefined, channel: string): string {
  if (!device) return "";
  const unit = deviceChannels(device).find((ch) => ch.key === channel)?.unit;
  return unit === "C" ? "°" : unit === "%" ? "%" : unit ? ` ${unit}` : "";
}

/** What the rule does, as an infinitive phrase: «apagar la luz Cocina», «poner Luz sala al
 *  80%», «abrir Persiana al 40%», «encender el ventilador de Aire oficina». */
export function actionText(data: SentenceData, set: SetAction, html = true): string {
  const device = data.devices.find((device) => device.id === set.nodeId);
  const ref = deviceText(data, set.nodeId, html);
  const category = device?.deviceCategory;
  const primary = set.channel === "power" || set.channel === "value";
  const noun = CHANNEL_NOUN[set.channel];
  // The channel as a noun phrase; a self-declared channel uses the label the device ships.
  const declared = device ? deviceChannels(device).find((ch) => ch.key === set.channel)?.label : "";
  const channelPhrase = noun ? `${noun[0]} ${noun[1]}` : declared || set.channel;

  if (typeof set.value === "boolean") {
    const verb = set.value ? "encender" : "apagar";
    return primary ? `${verb} ${ref}` : `${verb} ${channelPhrase} ${de(ref)}`;
  }

  const isLight = category === "light" || category === "dimmable-light";
  if (isLight && (primary || set.channel === "brightness")) {
    return Number(set.value) === 0 ? `apagar ${ref}` : `poner ${ref} al ${strong(`${set.value}%`, html)}`;
  }
  if (category === "blinds" && (primary || set.channel === "position")) {
    return Number(set.value) === 0 ? `cerrar ${ref}` : `abrir ${ref} al ${strong(`${set.value}%`, html)}`;
  }
  const value = strong(`${set.value}${channelUnit(device, set.channel)}`, html);
  return primary ? `poner ${ref} en ${value}` : `poner ${channelPhrase} ${de(ref)} en ${value}`;
}

/** The whole rule, trigger first. One action → one sentence, guards in parentheses.
 *  Several actions → the trigger once, then one short line per action (html), in the order
 *  they are tried. Plain text cannot break lines, so there the actions are counted. */
export function effectSentence(data: SentenceData, effect: Effect, html = true): string {
  const trigger = effect.trigger;
  const arms = effect.arms || [];

  // A condition restating the trigger's own sensor, shared by every arm, IS the trigger's
  // predicate («Cuando hay alguien en…») — say it once in the head, not once per action.
  const restates = (condition: ArmCondition): condition is SensorCond =>
    trigger.source === "sensor" && condition.kind === "sensor" && condition.nodeId === trigger.nodeId && condition.channel === trigger.channel;
  let hoisted: SensorCond | undefined;
  if (trigger.source === "sensor" && arms.length) {
    const first = arms[0].when.find(restates);
    const same = (condition: ArmCondition) => restates(condition) && condition.op === first!.op && condition.value === first!.value;
    if (first && arms.every((arm) => arm.when.some(same))) hoisted = first;
  }

  const head =
    trigger.source === "time"
      ? timeTriggerText(trigger.at)
      : `Cuando ${hoisted ? sensorCondText(data, hoisted, true, html) : bareTriggerText(data, trigger)}`;

  const lines = arms.map((arm, index) => {
    const guards = arm.when
      .filter((condition) => !(hoisted && restates(condition) && condition.op === hoisted.op && condition.value === hoisted.value))
      .map((condition) => guardText(data, condition, html));
    // First match wins: an unguarded action after guarded ones is the "otherwise".
    if (!guards.length && arms.length > 1 && index > 0) guards.push("en cualquier otro caso");
    return `${actionText(data, arm.set, html)}${guards.length ? ` (${guards.join(", ")})` : ""}`;
  });

  if (!lines.length) return `${head}, no hace nada.`;
  if (lines.length === 1) return `${head}, ${lines[0]}.`;
  if (!html) return `${head}, se usa la primera de ${lines.length} acciones que cumpla.`;
  return `${head}:${lines.map((line) => `<br>• ${line}`).join("")}`;
}

export class AutomationsListTabServiceClass {
  constructor() {}

  /**
   * Render a dynamic rule (trigger + arms) to a sentence a person could say, trigger first
   * (COPY.md): «Cuando no hay nadie en la cocina, apagar la luz Cocina.» Multi-arm rules
   * render the trigger once and one line per action. May carry <strong>/<br> (innerHTML).
   */
  parseEffectSentense(data: { devices: Device[]; sensors: Sensor[] }, effect: Effect) {
    const text = effectSentence(data, effect, true);
    effect.sentence = text;
    return text;
  }
}

export const AutomationsListTabService = new AutomationsListTabServiceClass();
