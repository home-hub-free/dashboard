/** The house as rooms: how devices and sensors are grouped, titled and summed up in one line. */
import { Sensor } from "../sensors/sensors.model";
import { sortTiles } from "./device-tile";
import { Device, DeviceGroup, roomLabel } from "./devices.model";
import { accText } from "./sensor-chip";

// Sensors and cameras with no room set fall under this bucket («Sin cuarto»).
export const UNASSIGNED = "_unassigned";

export function groupSummary(kind: DeviceGroup["kind"], devices: Device[]): string {
  if (kind === "cameras") {
    return `${devices.length} cámara${devices.length === 1 ? "" : "s"}`;
  }
  // The room says what a person would say: how many LIGHTS are on (a printing
  // printer or a running fan is not "on" in that sense — its own tile says so).
  // Nothing on = nothing to say: the header stays quiet.
  const on = countLightsOn(devices);
  if (on === 0) return "";
  return on === 1 ? "1 luz encendida" : `${on} luces encendidas`;
}

/** A light's level in words for the room's sentence. */
function lightPhrase(devices: Device[]): string {
  const lights = devices.filter((device) => device.deviceCategory === "light" || device.deviceCategory === "dimmable-light");
  const on = lights.filter((device) => device.isOn);
  if (!on.length) return "";
  if (on.length > 1) return `${on.length} luces encendidas`;
  const level = on[0].deviceCategory === "dimmable-light" ? Number(on[0].value) : NaN;
  return Number.isFinite(level) && level > 0 && level < 100 ? `luz al ${Math.round(level)}%` : "luz encendida";
}

/**
 * The room in one line, the way a person would say it: who or whether someone is
 * there, how warm it is, and what is on. Built only from what the room really has —
 * a room with no presence sensor and no camera says nothing about people.
 *   «Hay alguien · 18° · luz al 60%»   «No hay nadie»   «Ana · aire encendido»
 */
export function roomSentence(group: DeviceGroup, who?: string): string {
  const parts: string[] = [];
  if (who) parts.push(who);
  else if (group.envMotion === true) parts.push("Hay alguien");
  else if (group.envMotion === false) parts.push("No hay nadie");
  const cooler = group.devices.find((device) => device.deviceCategory === "evap-cooler");
  const roomTemp = cooler ? Number((cooler.value ?? {})["room-temp"]) : NaN;
  if (group.envReading) parts.push(group.envReading);
  else if (Number.isFinite(roomTemp)) parts.push(`${Math.round(roomTemp)}°`);
  const light = lightPhrase(group.devices);
  if (light) parts.push(light);
  if (cooler?.isOn) parts.push("aire encendido");
  for (const device of group.devices) {
    if (device.deviceCategory === "blinds" && device.isOn) parts.push("persiana abierta");
    if (device.manual && (device.deviceCategory === "light" || device.deviceCategory === "dimmable-light")) parts.push("luz en manual");
  }
  return parts.join(" · ");
}

export function hasLights(devices: Device[]): boolean {
  return devices.some((device) => device.deviceCategory === "light" || device.deviceCategory === "dimmable-light");
}

/** What kind of thing a tile is, in one word — its title when the name alone
 * would not tell it apart (the house has a light, a speaker and a sensor all
 * named after their room). */
const KIND_WORD: { [category: string]: string } = {
  light: "Luz",
  "dimmable-light": "Luz",
  "voice-satellite": "Bocina",
  "evap-cooler": "Aire",
  blinds: "Persiana",
  door: "Puerta",
  camera: "Cámara",
  printer: "Impresora",
};
const SENSOR_KIND_WORD: { [kind: string]: string } = {
  presence: "Presencia",
  motion: "Movimiento",
  "temp/humidity": "Clima",
};

/** Titles for one room: a device named like its room (or like a sibling in the
 * same room) is titled by its kind — "Luz", "Bocina" — and anything with a name
 * of its own keeps it. */
function titleTiles(devices: Device[], room: string): void {
  const norm = (text?: string) => (text || "").trim().toLowerCase();
  const counts = new Map<string, number>();
  devices.forEach((device) => counts.set(norm(device.name), (counts.get(norm(device.name)) || 0) + 1));
  for (const device of devices) {
    const kind = KIND_WORD[device.deviceCategory];
    const ambiguous = !!kind && (norm(device.name) === norm(room) || (counts.get(norm(device.name)) || 0) > 1);
    const title = ambiguous ? kind : device.name;
    if (device.title !== title) device.title = title;
  }
}

/** A sensor chip's label inside its room's card: its own name, or the kind of
 * sensor when the name only repeats the room's. */
function labelSensors(sensors: Sensor[], room: string): void {
  const norm = (text?: string) => (text || "").trim().toLowerCase();
  for (const sensor of sensors) {
    const label = norm(sensor.name) === norm(room) ? SENSOR_KIND_WORD[sensor.sensorType] || sensor.name : sensor.name;
    if (sensor.chipLabel !== label) sensor.chipLabel = label;
  }
}

/** How many light/dimmable tiles in the list are on — gates "Lights off". */
export function countLightsOn(devices: Device[]): number {
  return devices.filter(
    (device) => (device.deviceCategory === "light" || device.deviceCategory === "dimmable-light") && device.isOn,
  ).length;
}

type ZoneEnv = { reading?: string; acc?: string; humidity?: string; motion: boolean | null };

/** A temp/humidity value as two numbers. Already formatted by SensorsService, but parse
 * defensively: a WS race can still hand us the raw "t:h" string. */
function climateOf(value: any): { temp: number; moisture: number } {
  if (typeof value === "string" && value.includes(":")) {
    const [temp, moisture] = value.split(":").map(parseFloat);
    return { temp, moisture };
  }
  if (typeof value === "object") return { temp: parseFloat(value.temperature), moisture: parseFloat(value.humidity) };
  return { temp: NaN, moisture: NaN };
}

/**
 * A room's ambient glance, fused from its sensors: one temp/humidity reading and a
 * motion state — null when the room has no boolean sensor at all, so the header
 * shows nothing rather than a fake "clear". The temperature, its ± (if any) and the
 * humidity render as three pieces so the ± sits right after the number it qualifies.
 */
export function zoneEnv(sensors: Sensor[], zone: string): ZoneEnv {
  const inZone = sensors.filter((sensor) => (sensor.zone || "").trim() === zone);
  const booleans = inZone.filter((sensor) => sensor.type === "boolean");
  const env: ZoneEnv = { motion: booleans.length ? booleans.some((sensor) => sensor.value === true) : null };
  const climate = inZone.find((sensor) => sensor.type === "value" && sensor.value != null);
  if (!climate) return env;
  const { temp, moisture } = climateOf(climate.value);
  if (!Number.isFinite(temp)) return env;
  env.reading = `${temp}°`;
  env.acc = accText(climate.acc) || undefined;
  env.humidity = Number.isFinite(moisture) ? ` · ${moisture}%` : undefined;
  return env;
}

function push<Thing>(byZone: Map<string, Thing[]>, zone: string, thing: Thing) {
  (byZone.get(zone) ?? byZone.set(zone, []).get(zone)!).push(thing);
}

/** The devices of each room. A device with no room is not here, except a camera («Sin cuarto»). */
function devicesByZone(devices: Device[]): Map<string, Device[]> {
  const byZone = new Map<string, Device[]>();
  for (const device of devices) {
    const zoned = !!(device.zone && device.zone.trim());
    if (!zoned && device.deviceCategory !== "camera") continue;
    push(byZone, zoned ? device.zone! : UNASSIGNED, device);
  }
  return byZone;
}

/** The sensors of each room. «Ana en casa», «Alguien en casa» (the hub's who-is-home sensors) are about
 * people, not a room: they are read in Ajustes and «Presencia», and offered to the routines; Casa draws rooms. */
function sensorsByZone(sensors: Sensor[]): Map<string, Sensor[]> {
  const byZone = new Map<string, Sensor[]>();
  for (const sensor of sensors) {
    if (sensor.sensorType === "home") continue;
    push(byZone, (sensor.zone || "").trim() || UNASSIGNED, sensor);
  }
  return byZone;
}

/** Registry order first, then any zone that only appears on a device or sensor, «Sin cuarto» last. */
function orderedZones(zoneOrder: string[], present: string[]): string[] {
  const ordered: string[] = [];
  for (const zone of zoneOrder) if (present.includes(zone) && zone !== UNASSIGNED) ordered.push(zone);
  for (const zone of present) if (!ordered.includes(zone) && zone !== UNASSIGNED) ordered.push(zone);
  if (present.includes(UNASSIGNED)) ordered.push(UNASSIGNED);
  return ordered;
}

/** One room's group. Same scan order in every room: its camera, then lights → blinds →
 * doors → climate → speakers. Findability comes from the pattern repeating. */
function roomGroup(zone: string, devices: Device[], sensors: Sensor[], env: ZoneEnv, open: string): DeviceGroup {
  const list = sortTiles(devices);
  const room = zone === UNASSIGNED ? "" : zone;
  titleTiles(list, room);
  labelSensors(sensors, room);
  const group: DeviceGroup = {
    key: zone,
    label: room ? roomLabel(zone) : "Sin cuarto",
    kind: "zone",
    devices: list,
    sensors,
    summary: groupSummary("zone", list),
    collapsed: zone !== open,
    envReading: env.reading,
    envAcc: env.acc,
    envHumidity: env.humidity,
    envMotion: env.motion,
    presenceText: env.motion === null ? "" : env.motion ? "Hay alguien" : "No hay nadie",
    lightsOn: countLightsOn(list),
    hasLights: hasLights(list),
  };
  group.sentence = roomSentence(group);
  return group;
}

/**
 * The house as rooms: every device and sensor grouped by its `zone`. A camera belongs to the
 * room it watches. Rooms that only have sensors still get a row; a sensor or camera
 * with no room lands in «Sin cuarto». Devices with no room are NOT here — they are
 * the roomless "things" (see roomlessThings). Exactly one group is open (`open`): its
 * tiles render in the room page; every other group is just its row.
 */
export function buildGroups(devices: Device[], zoneOrder: string[], sensors: Sensor[], open = ""): DeviceGroup[] {
  const devicesIn = devicesByZone(devices);
  const sensorsIn = sensorsByZone(sensors);
  return orderedZones(zoneOrder, [...devicesIn.keys(), ...sensorsIn.keys()]).map((zone) => {
    const env = zone === UNASSIGNED ? { motion: null } : zoneEnv(sensors, zone);
    return roomGroup(zone, devicesIn.get(zone) ?? [], sensorsIn.get(zone) ?? [], env, open);
  });
}

/** Devices that belong to no room, each titled and ready to be a row of its own. */
export function roomlessThings(devices: Device[]): Device[] {
  const things = sortTiles(devices.filter((device) => !(device.zone && device.zone.trim()) && device.deviceCategory !== "camera"));
  things.forEach((device) => {
    const title = device.name && device.name.toLowerCase() !== device.deviceCategory ? device.name : KIND_WORD[device.deviceCategory] || device.name;
    if (device.title !== title) device.title = title;
  });
  return things;
}
