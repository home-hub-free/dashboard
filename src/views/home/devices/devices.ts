import { batteryGlance } from "../../../utils/battery";
import { Component } from "../../../core/component";
import { bus } from "../../../core/bus";
import { plainData } from "../../../core/plain-data";
import { store } from "../../../store/store";
import { showToaster } from "../../../components/popup-message/popup-message";
import {
  CameraControls,
  cameraPtzGoto,
  cameraPtzMove,
  cameraSetPrivacy,
  fetchCameraControls,
  setServerChannel,
  visionStreamUrl,
  ZoneOccupant,
  VisionCameraStatus,
} from "../../../utils/server-handler";
import template from "./devices.html?raw";
import { Device, DeviceGroup, DevicesTabState, roomLabel } from "./devices.model";
import { Sensor } from "../sensors/sensors.model";
import { SensorsTab } from "../sensors/sensors";
import { Channel, deviceChannels, isKnownCategory, isPlainObject, titleCaseKey, withChannelValue } from "./channels";
import { DevicesService, DevicesServiceClass } from "./devices.service";
import { openPrinterSheet } from "./printer-sheet";
import { printerActive, printerStatusLine } from "./printer.service";
import { openCameraControls } from "./camera-ctl.service";
import { CAM_NUDGE_MS, CAM_NUDGE_SPEED, openCameraLive } from "./camera-live/camera-live";
import { startVisionOccupancy, stopVisionOccupancy } from "../../../utils/vision-handler";
import { markSelfWrite } from "../../../utils/live-motion";

// Sensors and cameras with no room set fall under this bucket («Sin cuarto»).
const UNASSIGNED = "_unassigned";
/** From this width the room list and the open room sit side by side. */
const WIDE_AT = 900;

const TILE_ICON_ON: { [cat: string]: string } = {
  light: "iconoir-light-bulb-on",
  "dimmable-light": "iconoir-light-bulb-on",
};

// Compact tier: tap-is-the-whole-story devices render as a one-row plate — the
// tile earns extra rows only for a live control (a lit dimmable's brightness
// slider, the satellite's mic chip). Category-stable so tiles never jump tiers
// (and reshuffle the grid) when toggled; a camera-equipped satellite is media,
// never compact (hasCamView gate in decorateDevice).
const COMPACT_CATEGORIES = new Set([
  "light",
  "door",
  "blinds",
  "dimmable-light",
  "voice-satellite",
]);

// One scan order in every room: act-on-first (lights → blinds → doors), then
// climate, then speakers, with big media (cameras / camera satellites) sinking
// to the bottom of the section. Unknown categories sort between.
const CATEGORY_ORDER: { [cat: string]: number } = {
  light: 0,
  "dimmable-light": 1,
  blinds: 2,
  door: 3,
  "evap-cooler": 4,
  "voice-satellite": 6,
  printer: 7,
  camera: 8,
};

function tileOrder(device: Device): number {
  // The room's own camera opens its page (you look at the room, then act in it);
  // a camera-equipped speaker stays with the speakers.
  if (device.deviceCategory === "camera") return -1;
  const base = CATEGORY_ORDER[device.deviceCategory] ?? 5;
  return hasCamView(device) ? base + 10 : base;
}

/** Stable in-room tile order: category tier first, then name. */
function sortTiles(devices: Device[]): Device[] {
  return devices
    .slice()
    .sort((first, second) => tileOrder(first) - tileOrder(second) || first.name.localeCompare(second.name));
}
const TILE_ICON_OFF: { [cat: string]: string } = {
  light: "iconoir-light-bulb",
  "dimmable-light": "iconoir-light-bulb",
  blinds: "iconoir-windows",
  "evap-cooler": "iconoir-snow-flake",
  camera: "iconoir-video-camera",
  "voice-satellite": "iconoir-sound-high",
  printer: "iconoir-printing-page",
};

/**
 * A tile shows a vision-service live view when the node declares a camera-capability
 * `stream` block — a `camera` proper OR a camera-equipped `voice-satellite` (its OV2640
 * on the board's DVP connector). Gate on the block, not the category, so an audio-only
 * satellite stays picture-free and a ribboned one lights up automatically. `camera`
 * stays true even if the block hasn't landed yet (ONVIF/RTSP cams synthesize late).
 */
export function hasCamView(device: Device): boolean {
  return device.deviceCategory === "camera" || !!device.stream?.path;
}

/**
 * Decorate a device CLONE with the display-time fields the generic template renders
 * from: its channel projection (each tagged with the widget that renders it), the
 * lit/wide flags, the tile icon, and a one-line status. Only ever called on the
 * plain clones this view binds (never on the store's objects — sharing one object
 * between the store and a bind is the bindrjs in-place-proxification leak, audit
 * D1). Primitive fields write-if-changed so re-decorating a BOUND device (the
 * leaf-patch path) doesn't fire a change pipeline per untouched field.
 */
function decorateDevice(device: Device): Device {
  const put = <Key extends keyof Device>(key: Key, val: Device[Key]) => {
    if (device[key] !== val) device[key] = val;
  };
  const channels = deviceChannels(device);
  const actuators = channels.filter((channel) => channel.role === "actuator");
  const soleActuator = actuators.length === 1;

  channels.forEach((channel) => {
    if (channel.role === "sensor") channel.control = "readout";
    else if (channel.kind === "enum") channel.control = "readout";
    // A boolean setting is a switch, not a stepper (the stepper only makes sense
    // for a number — it was the cooler's target; a custom device may declare
    // boolean settings like "auto mode").
    else if (channel.role === "setting") channel.control = channel.kind === "boolean" ? "chip" : "stepper";
    else if (channel.kind === "boolean") channel.control = soleActuator ? "none" : "chip";
    // Number actuator (dimmable brightness): the slider is on the tile only
    // while the light is ON — it's the live "how bright" control. Off, the tile
    // is just the switch (tap restores the last level); setting a level while
    // off lives in the detail sheet.
    else channel.control = channel.precision || (channel.value as number) <= 0 ? "none" : "slider";
  });
  // Satellite tile = the glance + the one immediate control: the mic chip
  // (privacy). Volume / camera flip / eco / battery are occasional or set-once —
  // they live in the detail sheet's Controls section (control: "none" here).
  if (device.deviceCategory === "voice-satellite") {
    channels.forEach((channel) => {
      if (channel.key === "mic") channel.control = "chip";
      else channel.control = "none";
    });
  }

  // Cooler: the tile is glanceable, not exhaustive — one hero readout (room temp,
  // with the setpoint as its label) plus the fan/water chips. The outlet-air temp
  // (unit-temp — the air blowing out of the unit) and the target stepper are
  // demoted to the detail overlay, which already carries both.
  if (device.deviceCategory === "evap-cooler") {
    const target = Number((device.value ?? {}).target);
    channels.forEach((channel) => {
      if (channel.key === "unit-temp" || channel.key === "target") channel.control = "none";
      if (channel.key === "room-temp" && Number.isFinite(target)) channel.label = `deseada ${Math.round(target)}°`;
    });
  }

  // Printer: nozzle + bed readouts always (each labelled with its target while
  // heating), the progress % only while a job is on — it is the hero then.
  if (device.deviceCategory === "printer") {
    const value = device.value ?? {};
    const active = printerActive(value.state);
    channels.forEach((channel) => {
      if (channel.key === "progress") {
        channel.control = active ? "readout" : "none";
        channel.display = `${Math.round(Number(value.progress) || 0)}%`;
        channel.label = Number(value.layers) > 0 ? `capa ${Number(value.layer) || 0}/${value.layers}` : "avance";
      }
      if (channel.key === "nozzle" && Number(value.nozzleTarget) > 0) channel.label = `boquilla → ${Math.round(value.nozzleTarget)}°`;
      if (channel.key === "bed" && Number(value.bedTarget) > 0) channel.label = `cama → ${Math.round(value.bedTarget)}°`;
      if (channel.key !== "progress") channel.display = `${Math.round(Number(channel.value) || 0)}°`;
    });
  }

  // Battery readout only exists when the board actually has a cell: the blob key is
  // absent until the firmware's first report, and -1 means "slot empty". Same
  // presence rule for the camera Flip chip — audio-only satellites never report it.
  device.channels = channels.filter((channel) => {
    if (channel.key === "battery") return ((device.value ?? {}).battery ?? -1) >= 0;
    if (channel.key === "flip") return (device.value ?? {}).flip !== undefined;
    // Eco appears once the firmware reports the key (pre-eco satellites don't).
    if (channel.key === "eco") return (device.value ?? {}).eco !== undefined;
    // Sleep sounds: pre-noise firmware never reports the key (SATELLITE_SLEEP_SOUNDS 6.2).
    if (channel.key === "noise") return (device.value ?? {}).noise !== undefined;
    return true;
  });
  // Size is earned by content. Known categories keep their tuned tier; a custom
  // device is sized from its channel shape — one switch/level = a compact plate,
  // three or more live controls/readouts = a wide band like the cooler.
  const known = isKnownCategory(device.deviceCategory);
  const live = device.channels.filter((channel) => channel.control !== "none");
  const generic = !known && !hasCamView(device);
  put(
    "wide",
    device.deviceCategory === "evap-cooler" ||
      device.deviceCategory === "printer" ||
      hasCamView(device) ||
      (generic && live.length >= 3),
  );
  // One-row plate for tap-is-the-whole-story devices (a camera-equipped
  // satellite is media, never compact).
  put(
    "compact",
    (COMPACT_CATEGORIES.has(device.deviceCategory) && !hasCamView(device)) ||
      (generic && actuators.length <= 1 && live.length === 0),
  );
  // Camera live view comes from the vision-service (annotated MJPEG), never the cam
  // directly nor a relayed blob (§3.2/§6). `who` is filled by the occupancy poller.
  // A camera-equipped satellite gets the identical view (same vision-service worker,
  // keyed by device id) stacked above its normal audio/battery controls.
  put("hasCamView", hasCamView(device));
  if (device.hasCamView) {
    put("streamUrl", visionStreamUrl(device.id));
    // The control-bar :foreach must never see undefined — bindrjs renders the
    // region the instant `ptz` flips true, before the controls fetch lands.
    if (!device.presets) device.presets = [];
    // Privacy fields must be concrete before first render (:class needs ONE real
    // token); the occupancy poll + the toggle keep them fresh afterwards.
    put("privacy", !!device.privacy);
    put("privacyClass", device.privacy ? "cam-priv--on" : "cam-priv--off");
  }
  put(
    "isOn",
    device.deviceCategory === "printer"
      ? printerActive((device.value ?? {}).state)
      : actuators.some((channel) => (channel.kind === "boolean" ? channel.value === true : (channel.value as number) > 0)),
  );
  put("icon", (device.isOn ? TILE_ICON_ON : TILE_ICON_OFF)[device.deviceCategory]
    ?? TILE_ICON_OFF[device.deviceCategory]
    ?? genericIcon(device, actuators));
  put("status", computeStatus(device, actuators));
  // A power switch on the tile for the on/off-able things: one actuator, and the
  // dashboard (not the device) owns its value — blinds position, the cooler's two
  // chips and the printer have their own controls.
  put(
    "hasPower",
    soleActuator && !actuators[0].precision &&
      !["evap-cooler", "printer", "camera", "blinds", "voice-satellite"].includes(device.deviceCategory),
  );
  return device;
}

/** The tile body status line, per category. */
function computeStatus(device: Device, actuators: Channel[]): string {
  switch (device.deviceCategory) {
    case "light":
      return device.isOn ? "Encendida" : "Apagada";
    case "dimmable-light": {
      const value = actuators[0]?.value as number;
      return value > 0 ? `Encendida · ${Math.round(value)}%` : "Apagada";
    }
    case "blinds": {
      const value = actuators[0]?.value as number;
      return value > 0 ? `Abiertas · ${Math.round(value)}%` : "Cerradas";
    }
    case "voice-satellite": {
      // The mic chip shows its own state; the glance is the volume plus the one
      // battery fact that IS immediate — it's running low. Full % lives in the
      // detail sheet.
      const vol = device.channels?.find((channel) => channel.key === "volume")?.value as number;
      const battery = Number((device.value ?? {}).battery ?? -1);
      const low = battery >= 0 && battery <= 25 ? " · Batería baja" : "";
      const sleeping = (device.value ?? {}).noise === true ? " · Sonidos para dormir" : "";
      return `Volumen ${Math.round(vol ?? 0)}%${sleeping}${low}`;
    }
    case "evap-cooler": {
      const fan = actuators.find((channel) => channel.key === "fan")?.value === true;
      const water = actuators.find((channel) => channel.key === "water")?.value === true;
      if (fan && water) return "Enfriando · ventilador + agua";
      if (fan) return "Ventilador encendido";
      if (water) return "Bomba de agua encendida";
      return "En reposo";
    }
    case "printer":
      return printerStatusLine(device.value ?? {});
    default:
      return genericStatus(device, actuators);
  }
}

/** Tile chrome icon for a category no table knows: a switch for a pure actuator,
 * a gauge when it also reports readings, a chip when it has nothing live. */
function genericIcon(device: Device, actuators: Channel[]): string {
  const hasReadings = (device.channels || []).some((channel) => channel.role === "sensor");
  if (hasReadings) return "iconoir-dashboard-speed";
  if (actuators.length) return device.isOn ? "iconoir-switch-on" : "iconoir-switch-off";
  return "iconoir-electronics-chip";
}

/** Status line for a custom device, from its channels: a lone switch says On/Off,
 * a lone level says "On · 60%", several actuators list the ones that are on, and
 * with nothing writable the first reading leads ("72%"). */
function genericStatus(device: Device, actuators: Channel[]): string {
  const channels = device.channels || [];
  if (actuators.length === 1) {
    const channel = actuators[0];
    if (channel.kind === "boolean") return channel.value ? "Encendido" : "Apagado";
    return (channel.value as number) > 0 ? `Encendido · ${channel.display}` : "Apagado";
  }
  if (actuators.length > 1) {
    const on = actuators.filter((channel) => (channel.kind === "boolean" ? channel.value === true : (channel.value as number) > 0));
    return on.length ? on.map((channel) => channel.label).join(" · ") : "En reposo";
  }
  const reading = channels.find((channel) => channel.role === "sensor" && channel.control === "none");
  return reading ? `${reading.label} ${reading.display}` : "";
}

/**
 * Decorate a sensor CLONE for its room-card chip: an icon, which chip layout to
 * draw, and (for the generic layout) one formatted reading. Known kinds keep
 * their tuned chips; anything else — a custom-built probe — renders its value
 * with the unit the hub forwarded (declared channel unit, or the node's own).
 */
export function decorateSensor(sensor: Sensor): Sensor {
  const put = <Key extends keyof Sensor>(key: Key, val: Sensor[Key]) => {
    if (sensor[key] !== val) sensor[key] = val;
  };
  const value: any = sensor.value;
  const isTH =
    sensor.sensorType === "temp/humidity" ||
    (isPlainObject(value) && "temperature" in value && "humidity" in value);
  const isBool = sensor.type === "boolean" || typeof value === "boolean";
  put("icon", SENSOR_ICONS[sensor.sensorType] ?? (isBool ? "iconoir-running" : "iconoir-dashboard-speed"));
  put("chipKind", isBool ? "boolean" : isTH ? "th" : "generic");
  put("reading", isBool || isTH ? "" : sensorReading(sensor));
  put("boolText", isBool ? boolText(sensor) : "");
  put("accText", isTH ? accText(sensor.acc) : "");
  const batt = batteryGlance(sensor);
  put("battText", batt.text);
  put("battIcon", batt.icon);
  put("battState", batt.state);
  return sensor;
}


/** A temperature's ± as reported by a self-calibrating sensor node ("±0.3"), or
 * "" for sensors that don't report one. */
export function accText(acc: unknown): string {
  const number = Number(acc);
  return acc !== undefined && acc !== null && Number.isFinite(number) ? `±${number.toFixed(1)}` : "";
}

/** What a boolean chip says. Presence and motion sensors answer "is someone
 * there"; any other on/off probe just says whether it is on. */
function boolText(sensor: Sensor): string {
  const on = sensor.value === true;
  if (sensor.sensorType === "presence" || sensor.sensorType === "motion") return on ? "Hay alguien" : "No hay nadie";
  return on ? "Encendido" : "Apagado";
}

const SENSOR_ICONS: { [kind: string]: string } = {
  motion: "iconoir-walking",
  presence: "iconoir-running",
  "temp/humidity": "iconoir-home-temperature-in",
};

function sensorReading(sensor: Sensor): string {
  const value: any = sensor.value;
  const unitFor = (key?: string) =>
    sensor.channels?.find((channel) => channel.key === key)?.unit ?? (key ? undefined : sensor.unit) ?? sensor.unit ?? "";
  const fmt = (raw: any, unit: string) => {
    const num = Number(raw);
    const text = Number.isFinite(num) ? (Number.isInteger(num) ? String(num) : num.toFixed(1)) : String(raw ?? "—");
    return unit === "%" || unit === "°" ? `${text}${unit}` : unit ? `${text} ${unit}` : text;
  };
  if (isPlainObject(value)) {
    const parts = Object.entries(value)
      .filter(([, reading]) => reading !== null && reading !== undefined && typeof reading !== "object")
      .map(([key, reading]) => `${titleCaseKey(key)} ${typeof reading === "boolean" ? (reading ? "encendido" : "apagado") : fmt(reading, unitFor(key))}`);
    return parts.join(" · ") || "—";
  }
  if (value === null || value === undefined || value === "") return "—";
  return fmt(value, unitFor());
}

/** The camera tile's "who is here" headline (§6) — the high-value surface. Names the
 * household members present, counts guests, falls back to a neutral count for unknown
 * people, and "Empty" when no one's there.
 *
 * SMART_FACE_ID honesty: a household member whose identity is only ASSUMED (still person
 * held by position across a track dropout, not a live face read) renders HEDGED ("David?").
 * And a `guest` only counts as a guest when its confidence clears GUEST_CONF_FLOOR — a
 * sub-floor guest is a weak/noisy read, folded into the neutral count instead of asserting
 * "1 guest" (the over-count this whole feature exists to stop). */
const GUEST_CONF_FLOOR = 0.45;

function summariseOccupants(occ: ZoneOccupant[] | undefined): string {
  if (!occ || occ.length === 0) return "Nadie a la vista";
  const names = occ
    .filter((occupant) => occupant.class === "household" && occupant.name)
    .map((occupant) => (occupant.assumed ? `${occupant.name}?` : (occupant.name as string)));
  // A guest is only counted as one when it's a confident read; weaker guest reads fold
  // into the neutral bucket rather than over-asserting a distinct visitor.
  const guests = occ.filter((occupant) => occupant.class === "guest" && occupant.confidence >= GUEST_CONF_FLOOR).length;
  const unknown = occ.filter(
    (occupant) => occupant.class === "unknown" || (occupant.class === "guest" && occupant.confidence < GUEST_CONF_FLOOR),
  ).length;
  const parts: string[] = [];
  if (names.length) parts.push(names.join(", "));
  if (guests) parts.push(`${guests} invitado${guests === 1 ? "" : "s"}`);
  if (unknown && !names.length && !guests) parts.push(`${unknown} ${unknown === 1 ? "persona" : "personas"}`);
  else if (unknown) parts.push(`${unknown} más`);
  return parts.join(" + ") || `${occ.length} ${occ.length === 1 ? "persona" : "personas"}`;
}

/** Camera tile health badge — answers the two questions at a glance: is the camera
 * making frames (blobs), and is the box actually detecting on them? Traffic-light:
 *   green  "live · detecting/ID on" — frames fresh AND a real perception backend
 *   amber  "live · no detection"    — frames fresh but detector is the null stub
 *   amber  "stalled"                — worker present but frames went stale
 *   red    "offline" / "no worker"  — no frames / vision-service has no worker
 * The tooltip carries the raw counters (frames_seen, frame age, backend names). */
function summariseCamHealth(
  st: VisionCameraStatus | undefined,
): { text: string; state: "ok" | "warn" | "down" | "priv"; title: string } {
  if (!st) {
    // Resident-facing word, not infra jargon; the tooltip keeps the real cause.
    return { text: "Sin conexión", state: "down", title: "El servicio de visión no tiene esta cámara (no está en su lista o no tiene dirección de video)" };
  }
  if (st.privacy) {
    return { text: "Privacidad", state: "priv", title: "Privacidad: esta cámara no se transmite, no se graba y no se analiza" };
  }
  const title =
    `cuadros: ${st.frames_seen} · último cuadro: hace ${st.last_frame_age_s ?? "—"} s · ` +
    `detector: ${st.detector} · caras: ${st.face} · grabación: ${st.rec_mode}`;
  const fresh = st.connected && st.last_frame_age_s !== null && st.last_frame_age_s < 5;
  if (!st.connected || st.last_frame_age_s === null) return { text: "Sin conexión", state: "down", title };
  if (!fresh) return { text: "Detenida", state: "warn", title };
  if (st.detector === "null") return { text: "En vivo · sin detección", state: "warn", title };
  return { text: st.face === "null" ? "En vivo · detectando" : "En vivo · reconoce caras", state: "ok", title };
}

// PTZ nudge tuning (CAM_NUDGE_*) lives in camera-live/camera-live — shared with the lightbox.

/** Display name for a camera that exists only in the vision roster (static RTSP
 * fleet — no hub device row carrying a user-set name): its zone, capitalized. */
function camDisplayName(status: VisionCameraStatus): string {
  const zone = (status.zone || "").trim();
  if (zone && zone !== "_") return zone.charAt(0).toUpperCase() + zone.slice(1);
  return status.id;
}

function groupSummary(kind: DeviceGroup["kind"], devices: Device[]): string {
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
function roomSentence(group: DeviceGroup, who?: string): string {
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

function hasLights(devices: Device[]): boolean {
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
function countLightsOn(devices: Device[]): number {
  return devices.filter(
    (device) => (device.deviceCategory === "light" || device.deviceCategory === "dimmable-light") && device.isOn,
  ).length;
}

/**
 * A room's ambient glance, fused from its sensors: one temp/humidity reading
 * (already formatted by SensorsService — "26 °C"/"40 %" — but parse defensively:
 * a WS race can still hand us the raw "t:h" string) and a motion state — null
 * when the room has no boolean sensor at all, so the header shows nothing
 * rather than a fake "clear".
 */
function zoneEnv(sensors: Sensor[], zone: string): { reading?: string; acc?: string; humidity?: string; motion: boolean | null } {
  const inZone = sensors.filter((sensor) => (sensor.zone || "").trim() === zone);
  let reading: string | undefined;
  let acc: string | undefined;
  let humidity: string | undefined;
  const th = inZone.find((sensor) => sensor.type === "value" && sensor.value != null);
  if (th) {
    const value: any = th.value;
    let temp = NaN;
    let moisture = NaN;
    if (typeof value === "string" && value.includes(":")) {
      [temp, moisture] = value.split(":").map(parseFloat);
    } else if (typeof value === "object") {
      temp = parseFloat(value.temperature);
      moisture = parseFloat(value.humidity);
    }
    // The temperature, its ± (if any) and the humidity render as three pieces so
    // the ± sits right after the number it qualifies.
    if (Number.isFinite(temp)) {
      reading = `${temp}°`;
      acc = accText(th.acc) || undefined;
      humidity = Number.isFinite(moisture) ? ` · ${moisture}%` : undefined;
    }
  }
  const booleans = inZone.filter((sensor) => sensor.type === "boolean");
  const motion = booleans.length ? booleans.some((sensor) => sensor.value === true) : null;
  return { reading, acc, humidity, motion };
}

/**
 * The house as rooms: every device and sensor grouped by its `zone` (registry order
 * first, then any zone that only appears on a device/sensor). A camera belongs to the
 * room it watches. Rooms that only have sensors still get a row; a sensor or camera
 * with no room lands in «Sin cuarto». Devices with no room are NOT here — they are
 * the roomless "things" (see roomlessThings). Exactly one group is open (`open`): its
 * tiles render in the room page; every other group is just its row.
 */
function buildGroups(devices: Device[], zoneOrder: string[], sensors: Sensor[], open = ""): DeviceGroup[] {
  const byZone = new Map<string, Device[]>();
  for (const device of devices) {
    const zoned = !!(device.zone && device.zone.trim());
    if (!zoned && device.deviceCategory !== "camera") continue;
    const zone = zoned ? device.zone! : UNASSIGNED;
    (byZone.get(zone) ?? byZone.set(zone, []).get(zone)!).push(device);
  }
  const sensorsByZone = new Map<string, Sensor[]>();
  for (const sensor of sensors) {
    // «Ana en casa», «Alguien en casa» (the hub's who-is-home sensors) are about people, not a room: they are read
    // in Ajustes and «Presencia», and offered to the routines; Casa draws rooms.
    if (sensor.sensorType === "home") continue;
    const zone = (sensor.zone || "").trim() || UNASSIGNED;
    (sensorsByZone.get(zone) ?? sensorsByZone.set(zone, []).get(zone)!).push(sensor);
  }

  const ordered: string[] = [];
  const wants = (zone: string) => byZone.has(zone) || sensorsByZone.has(zone);
  for (const zone of zoneOrder) if (wants(zone) && zone !== UNASSIGNED) ordered.push(zone);
  for (const zone of [...byZone.keys(), ...sensorsByZone.keys()]) if (!ordered.includes(zone) && zone !== UNASSIGNED) ordered.push(zone);
  if (wants(UNASSIGNED)) ordered.push(UNASSIGNED);

  return ordered.map((zone) => {
    // Same scan order in every room: its camera, then lights → blinds → doors →
    // climate → speakers. Findability comes from the pattern repeating.
    const list = sortTiles(byZone.get(zone) ?? []);
    const room = zone === UNASSIGNED ? "" : zone;
    titleTiles(list, room);
    labelSensors(sensorsByZone.get(zone) ?? [], room);
    const env = room ? zoneEnv(sensors, zone) : { reading: undefined, acc: undefined, humidity: undefined, motion: null };
    const group: DeviceGroup = {
      key: zone,
      label: room ? roomLabel(zone) : "Sin cuarto",
      kind: "zone",
      devices: list,
      sensors: sensorsByZone.get(zone) ?? [],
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
  });
}

/** Devices that belong to no room, each titled and ready to be a row of its own. */
function roomlessThings(devices: Device[]): Device[] {
  const things = sortTiles(devices.filter((device) => !(device.zone && device.zone.trim()) && device.deviceCategory !== "camera"));
  things.forEach((device) => {
    const title = device.name && device.name.toLowerCase() !== device.deviceCategory ? device.name : KIND_WORD[device.deviceCategory] || device.name;
    if (device.title !== title) device.title = title;
  });
  return things;
}

class DevicesTabClass extends Component<DevicesTabState> {
  devicesService: DevicesServiceClass;
  private unsubscribeUpdate?: () => void;
  private unsubscribeOccupancy?: () => void;
  private unsubscribeCameras?: () => void;
  private unsubscribeDevices?: () => void;
  private unsubscribeSensors?: () => void;
  private unsubscribeSync?: () => void;
  private zoneOccupants: Record<string, ZoneOccupant[]> = {};
  private camStatus: Record<string, VisionCameraStatus> = {};
  /** The open room ("" = just the list). Not persisted: the app opens on the house. */
  private openKey = "";
  // "On only" board view (session-only, not persisted).
  // Latest per-camera worker statuses (vision poll) — kept so vision-only tiles can
  // be re-synthesized after a store sync replaces bind.devices.
  private lastCameras: VisionCameraStatus[] = [];
  // Per-camera control summary (capabilities/presets/imaging) via the hub proxy —
  // fetched once per camera when the poll first shows it is ONVIF-capable.
  private camControls: Record<string, CameraControls> = {};
  private camCtlRequested = new Set<string>();
  // Identity snapshots of the last store arrays this view fully processed. A
  // per-item update re-`set`s the SAME array (store/actions.ts), so reference
  // equality is the discriminator between "one item changed" (cheap leaf path —
  // bus `device:update` / refreshZoneEnv) and a structural replacement (full
  // sync / declare) that needs the whole-tree rebuild.
  private lastDevicesRef?: Device[];
  private lastSensorsRef?: Sensor[];

  constructor(devicesService: DevicesServiceClass) {
    super();
    this.devicesService = devicesService;
  }

  /** Plain clones of the store's sensors — everything bound (or embedded in the
   * bound groups) must be a fresh copy, never the store's own objects (audit D1). */
  private sensorsSnapshot(): Sensor[] {
    return (store.get("sensors") || []).map((sensor) => decorateSensor(plainData(sensor)));
  }

  /** Rebuild the room-grouped view from the flat `devices` array. Cheap + derived, so
   * we recompute (and reassign, to re-render the gated sections) on any structural
   * change: store sync, declare, zone edit, opening a room. Per-report
   * sensor ticks take the refreshZoneEnv leaf path instead. */
  private groups(): DeviceGroup[] {
    const groups = buildGroups(this.bind.devices || [], store.get("zones") || [], this.sensorsSnapshot(), this.openKey);
    groups.forEach((group) => { group.sentence = this.sentenceFor(group); });
    return groups;
  }

  /**
   * Structural reassign with a verified retry. bindrjs 1.5.1 can THROW mid-pass
   * when a keyed :foreach shrinks (filter / "On only"): it recomputes a handler
   * for a tile it has already detached, its own error wrapper then dies on
   * `undefined.trim()`, and the exception aborts the rest of the rebind — so the
   * first two rooms update and the other twelve keep their old tiles (reproduced
   * at 94 tiles, any delay after load). The exception also escaped the event
   * handler, so nothing after the assignment ever ran. A second identical assign
   * ~40ms later paints correctly every time, so: assign (swallowing that throw),
   * then verify the rendered tile count against the expected one and assign
   * once more if they disagree. No flicker in the common case; self-heals in
   * the buggy one.
   */
/** The room's sentence with what the cameras add: who is there by name, or — in a
   * room that only has a camera — that nobody is in view. */
  private sentenceFor(group: DeviceGroup): string {
    const occ = this.zoneOccupants[group.key];
    if (occ && occ.length) return roomSentence(group, summariseOccupants(occ));
    const watched = group.envMotion == null && group.devices.some((device) => device.deviceCategory === "camera" && !device.privacy && this.camStatus[device.id]);
    return roomSentence(group, watched ? "Nadie a la vista" : undefined);
  }

  /** Leaf refresh of every row's sentence (lights flip, sensors tick, people move). */
  private refreshSentences() {
    if (!this.mounted) return;
    (this.bind.groups || []).forEach((group) => {
      const sentence = this.sentenceFor(group);
      if (group.sentence !== sentence) group.sentence = sentence;
    });
  }

    private setGroups() {
    this.assignGroups();
    setTimeout(() => {
      if (!this.mounted) return;
      const expected = (this.bind.groups || []).reduce(
        (count, group) => count + (group.collapsed ? 0 : (group.devices || []).length),
        0,
      );
      const rendered = document.querySelectorAll("#devices .device-tile:not(.skeleton)").length;
      if (rendered !== expected) this.assignGroups();
    }, 40);
  }

  private assignGroups() {
    try {
      let groups = this.groups();
      // A wide screen has room for the list AND a room: open the first one rather
      // than leaving half the screen empty. A phone opens on the list.
      if (!groups.some((group) => !group.collapsed)) {
        this.openKey = groups.length && window.innerWidth >= WIDE_AT ? groups[0].key : "";
        if (this.openKey) groups = this.groups();
      }
      this.bind.groups = groups;
      this.bind.things = roomlessThings(this.bind.devices || []);
      if (this.bind.openKey !== this.openKey) this.bind.openKey = this.openKey;
    } catch (err) {
      console.warn("devices: groups rebind threw (bindrjs keyed-list shrink) — retrying", err);
    }
  }

  mount() {
    // A second mount without an unmount (the view's `ready` can fire after a quick
    // navigation already replaced it) used to orphan the first store subscription:
    // it then ran against a dropped Bind on every resync and threw
    // "mount() has not been called", aborting the sync for the whole app.
    if (this.mounted) this.unmount();
    // ONE decorated clone set feeds both the flat list and the groups — the
    // store's own objects never enter the bind (audit D1).
    const initial = (store.get("devices") || []).map((device) => decorateDevice(plainData(device)));
    this.lastDevicesRef = store.get("devices");
    this.lastSensorsRef = store.get("sensors");
    this.createBind({
      id: "devices",
      template,
      bind: {
        devices: initial,
        groups: buildGroups(initial, store.get("zones") || [], this.sensorsSnapshot()),
        hasDevices: initial.length > 0,
        openKey: "",
        things: [],
        // Skeleton plates until the first full resync settles (sync:done) — a
        // fresh boot has an empty store and we must not flash "no devices".
        loading: initial.length === 0,

        // A row tap opens the room (structural: the open group's tiles render, the
        // previous one's are removed — which also stops its camera stream).
        openRoom: (key: string) => {
          if (this.openKey === key && window.innerWidth >= WIDE_AT) return;
          this.openKey = key;
          this.setGroups();
          document.getElementById("main-content")?.scrollTo?.({ top: 0 });
        },
        closeRoom: () => {
          this.openKey = "";
          // setGroups would re-open the first room on a wide screen; a phone gets the list.
          this.setGroups();
        },

        // The row's switch = the room's lights. Any light on → all off; all off →
        // all on (a dimmable returns to the level it had, or full the first time).
        onRoomPower: (event: Event, key: string) => {
          event.stopPropagation();
          const group = (this.bind.groups || []).find((group) => group.key === key);
          if (!group) return;
          const lights = (this.bind.devices || []).filter(
            (device) => (device.zone || "") === key && (device.deviceCategory === "light" || device.deviceCategory === "dimmable-light"),
          );
          const turnOn = !lights.some((device) => device.isOn);
          for (const device of lights) {
            const primary = (device.channels || []).find((channel) => channel.role === "actuator");
            if (!primary || !!device.isOn === turnOn) continue;
            if (primary.kind === "boolean") this.writeChannel(device, primary, turnOn);
            else {
              if (!turnOn) (device as any)._last = primary.value;
              this.writeChannel(device, primary, turnOn ? (device as any)._last || primary.max : 0);
            }
          }
          this.refreshSummaries();
        },

        // Rows are buttons: Enter / Space do what a tap does.
        onRowKey: (event: KeyboardEvent, key: string, thing: boolean) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          if ((event.target as HTMLElement).closest(".switch")) return; // the switch handles its own keys
          event.preventDefault();
          if (thing) this.bind.onThingClick(key);
          else this.bind.openRoom(key);
        },

        // A roomless thing with one on/off actuator (a light with no room) gets the
        // same switch a tile would.
        onThingPower: (event: Event, id: string) => {
          const device = (this.bind.devices || []).find((device) => device.id === id);
          if (device) this.bind.onTilePower(event, device);
          else event.stopPropagation();
        },

        // A roomless thing's row opens its own sheet.
        onThingClick: (id: string) => {
          const device = (this.bind.devices || []).find((device) => device.id === id);
          if (!device) return;
          const target = document.getElementById(`thing-${id}`) || document.body;
          if (device.deviceCategory === "printer") openPrinterSheet({ target }, device, this.devicesService.sheetSettings(device));
          else this.devicesService.editClick({ target }, device);
        },

        // Header action: every light in the room, off — one tap on the way out.
        onLightsOff: (event: Event, key: string) => {
          event.stopPropagation();
          const group = (this.bind.groups || []).find((group) => group.key === key);
          if (!group) return;
          for (const device of group.devices) {
            if (device.deviceCategory !== "light" && device.deviceCategory !== "dimmable-light") continue;
            const primary = (device.channels || []).find((channel) => channel.role === "actuator");
            if (!primary || !device.isOn) continue;
            this.writeChannel(device, primary, primary.kind === "boolean" ? false : 0);
          }
          this.assignGroups();
        },



        // ONE rule for every tile: tapping the tile OPENS it (a camera opens its
        // live view, everything else its sheet). Whatever acts immediately is a
        // visible control ON the tile — the power switch, the cooler's chips, the
        // mic chip, a slider — never the tile body. (Before, the same tap toggled a
        // light, did nothing on the cooler and opened a sheet on the printer.)
        onTileClick: (device: Device) => {
          const cat = device.deviceCategory;
          if (cat === "camera") {
            openCameraLive({ target: this.tileEl(device.id) }, device);
            return;
          }
          if (cat === "printer") {
            openPrinterSheet({ target: this.tileEl(device.id) }, device, this.devicesService.sheetSettings(device));
            return;
          }
          this.devicesService.editClick({ target: this.tileEl(device.id) }, device);
        },

        // The tile's power switch: on/off for the device's one actuator. A dimmable
        // light comes back at the level it had (or full the first time).
        onTilePower: (event: Event, device: Device) => {
          event.stopPropagation();
          const primary = (device.channels || []).find((channel) => channel.role === "actuator");
          if (!primary) return;
          if (primary.kind === "boolean") {
            this.writeChannel(device, primary, !primary.value);
          } else {
            const value = primary.value as number;
            if (value > 0) {
              (device as any)._last = value;
              this.writeChannel(device, primary, 0);
            } else {
              this.writeChannel(device, primary, (device as any)._last || primary.max);
            }
          }
        },

        // Boolean chips (cooler fan/water).
        onChannelSet: (event: Event, deviceId: string, channelKey: string, value: boolean | number) => {
          event.stopPropagation();
          const found = this.find(deviceId, channelKey);
          if (found) this.writeChannel(found.device, found.channel, value);
        },

        // Number actuator slider (dimmable brightness) — commit on change.
        onChannelSlider: (event: Event, deviceId: string, channelKey: string) => {
          event.stopPropagation();
          const found = this.find(deviceId, channelKey);
          if (found) this.writeChannel(found.device, found.channel, parseInt((event.target as HTMLInputElement).value));
        },

        // Number setting stepper (cooler target).
        onChannelStep: (event: Event, deviceId: string, channelKey: string, dir: -1 | 1) => {
          event.stopPropagation();
          const found = this.find(deviceId, channelKey);
          if (!found) return;
          const { channel } = found;
          const next = Math.min(channel.max, Math.max(channel.min, (channel.value as number) + dir * channel.step));
          if (next !== channel.value) this.writeChannel(found.device, channel, next);
        },

        stop: (event: Event) => event.stopPropagation(),
        onEditClick: (event: any, device: Device) => {
          event.stopPropagation();
          if (device.deviceCategory === "printer") {
            // One sheet for the printer: the ⋯ opens the same one as the tile.
            openPrinterSheet({ target: this.tileEl(device.id) }, device, this.devicesService.sheetSettings(device));
            return;
          }
          this.devicesService.editClick(event, device);
        },

        // Sensor chip (room-card sensor row) → the sensor detail overlay.
        // Delegates to the headless sensors component, which owns the overlay's
        // calibration / radar-debug actions.
        onSensorClick: (event: Event, sensorId: string) => {
          event.stopPropagation();
          const sensor = (store.get("sensors") || []).find((sensor) => sensor.id === sensorId);
          if (sensor) SensorsTab.sensorTouchEnd(event, sensor);
        },

        // Camera banner tap = the fullscreen live lightbox. Cameras also get here
        // via the whole-tile tap (propagation is stopped so it opens once); for a
        // camera-equipped satellite the banner is the ONLY expand path — its tile
        // body is the audio controls, so the tile tap can't mean "watch".
        onCamExpand: (event: Event, device: Device) => {
          event.stopPropagation();
          openCameraLive({ target: this.tileEl(device.id) }, device);
        },

        // Camera ⋯ — the config path (tap on the tile itself = live lightbox).
        // Vision-roster cams have no hub device row, so the hub edit overlay
        // doesn't apply; they get the camera tune overlay (views + image).
        onCamEdit: (event: any, device: Device) => {
          event.stopPropagation();
          if (device.visionOnly) this.openCamTune(device);
          else this.devicesService.editClick({ target: this.tileEl(device.id) }, device);
        },

        // ── camera tile controls (CAMERA_ONVIF_CONTROL_PLAN §2/§4) ────────────
        // One tap = one short auto-stopped nudge; the arrows can never leave the
        // camera moving. Fire-and-forget with a toast on failure — the live view
        // itself is the feedback.
        onCamNudge: (event: Event, deviceId: string, dx: number, dy: number) => {
          event.stopPropagation();
          cameraPtzMove(deviceId, dx * CAM_NUDGE_SPEED, dy * CAM_NUDGE_SPEED, CAM_NUDGE_MS)
            .then((ok) => {
              if (!ok) showToaster({ message: "No se pudo mover la cámara", from: "bottom", timer: 2000 });
            });
        },

        onCamGoto: (event: Event, deviceId: string, token: string) => {
          event.stopPropagation();
          cameraPtzGoto(deviceId, token).then((ok) => {
            if (!ok) showToaster({ message: "No se pudo ir a esa vista", from: "bottom", timer: 2000 });
          });
        },

        onCamSettings: (event: any, deviceId: string) => {
          event.stopPropagation();
          const device = this.findCamera(deviceId);
          if (device) this.openCamTune(device);
        },

        // Privacy switch — the "stop watching this camera" control (label-row shield).
        onCamPrivacy: (event: Event, device: Device) => {
          event.stopPropagation();
          this.toggleCamPrivacy(device);
        },
      },
    });

    // One path builds the list (open room on a wide screen, roomless things, sentences):
    // run it once for the first paint too.
    this.assignGroups();

    this.unsubscribeDevices = store.subscribe("devices", (devices) => {
      // Same array reference = a per-device update tick — that delta already
      // arrived as the bus `device:update` leaf-patch; only a structural
      // replacement (full sync, declare) pays for the whole-tree rebuild.
      if (devices === this.lastDevicesRef) return;
      this.lastDevicesRef = devices;
      this.rebuildFromStore(devices);
    });

    // Room headers carry the zone's ambient glance — leaf-refresh them on
    // per-report sensor ticks; rebuild the groups only when the roster itself
    // changed (declare / full sync = new array).
    this.unsubscribeSensors = store.subscribe("sensors", (sensors) => {
      if (sensors === this.lastSensorsRef) {
        this.refreshZoneEnv();
        return;
      }
      this.lastSensorsRef = sensors;
      this.assignGroups();
    });


    // First full resync settled (either way) → leave the skeleton state. On
    // failure the empty state + offline banner tell the real story.
    this.unsubscribeSync = bus.on("sync:done", () => {
      this.bind.loading = false;
    });

    this.unsubscribeUpdate = bus.on("device:update", (updatedDevice) => {
      this.onDeviceUpdate(updatedDevice);
    });

    // Camera "who is here" headline — fed by the vision-service occupancy poller.
    this.unsubscribeOccupancy = bus.on("vision:occupancy", (zones) => {
      this.zoneOccupants = zones || {};
      this.applyOccupancy();
    });
    // Per-camera worker health (same poll) — drives the tile's stream/detection
    // badge, synthesizes tiles for vision-roster-only cameras (static RTSP fleet),
    // and lazily fetches each ONVIF camera's control summary (D-pad/presets/image).
    this.unsubscribeCameras = bus.on("vision:cameras", (cameras) => {
      this.camStatus = {};
      (cameras || []).forEach((camera) => (this.camStatus[camera.id] = camera));
      this.syncVisionTiles(cameras || []);
      this.fetchCamControls(cameras || []);
      this.applyOccupancy();
    });
    startVisionOccupancy();
  }

  unmount() {
    this.unsubscribeDevices?.();
    this.unsubscribeSensors?.();
    this.unsubscribeSync?.();
    this.unsubscribeUpdate?.();
    this.unsubscribeOccupancy?.();
    this.unsubscribeCameras?.();
    stopVisionOccupancy();
    super.unmount();
  }

  /** Full rebuild from a structurally-new store array: decorate fresh clones,
   * re-merge vision-only tiles, rebuild the groups. */
  private rebuildFromStore(devices: Device[]) {
    if (!this.mounted) return;
    this.bind.devices = devices.map((device) => decorateDevice(plainData(device)));
    // A store sync replaces the array — re-merge the vision-only camera tiles.
    this.syncVisionTiles(this.lastCameras);
    this.bind.hasDevices = this.bind.devices.length > 0;
    if (this.bind.hasDevices) this.bind.loading = false;
    this.assignGroups();
    this.applyOccupancy();
  }

  /** Leaf-refresh every zone header's ambient glance (reading + motion lamp) and
   * the room-card sensor chips from the store, without rebuilding the groups.
   * Write-if-changed so an unchanged periodic report costs near nothing. */
  private refreshZoneEnv() {
    if (!this.mounted) return;
    const sensors = store.get("sensors") || [];
    (this.bind.groups || []).forEach((group) => {
      group.sensors?.forEach((chip) => {
        const src = sensors.find((sensor) => sensor.id === chip.id);
        if (!src) return;
        if (
          JSON.stringify(chip.value) !== JSON.stringify(src.value) ||
          chip.acc !== src.acc ||
          chip.battery !== src.battery ||
          chip.chargerFault !== src.chargerFault
        ) {
          chip.value = plainData(src.value);
          chip.acc = src.acc;
          chip.battery = src.battery;
          chip.chargerFault = src.chargerFault;
          decorateSensor(chip);
        }
      });
      if (group.kind !== "zone" || group.key === UNASSIGNED) return;
      const env = zoneEnv(sensors, group.key);
      if (group.envReading !== env.reading) group.envReading = env.reading;
      if (group.envAcc !== env.acc) group.envAcc = env.acc;
      if (group.envHumidity !== env.humidity) group.envHumidity = env.humidity;
      if (group.envMotion !== env.motion) group.envMotion = env.motion;
      const presence = env.motion === null ? "" : env.motion ? "Hay alguien" : "No hay nadie";
      if (group.presenceText !== presence) group.presenceText = presence;
    });
    this.refreshSentences();
  }

  /** Recompute each group's header summary in place (leaf mutation → just the header
   * text repaints) so "2 on" tracks live toggles without rebuilding/re-rendering every
   * tile. group.devices share refs with bind.devices, so isOn is already fresh. */
  private refreshSummaries() {
    if (!this.mounted) return;
    (this.bind.groups || []).forEach((group) => {
      const summary = group.devices.length ? groupSummary(group.kind, group.devices) : "";
      if (group.summary !== summary) group.summary = summary;
      // Leaf mutation: the header lamp / "Lights off" affordance track via
      // :class bindings (class bindings re-evaluate on leaf ticks; :if doesn't).
      const lightsOn = countLightsOn(group.devices);
      if (group.lightsOn !== lightsOn) group.lightsOn = lightsOn;
    });
    this.refreshSentences();
  }

  /** Reconcile tiles for cameras that live only in the vision roster (static RTSP
   * fleet — they never declare to the hub): push a synthetic camera Device into the
   * BOUND devices array (the same path a hub `device:declare` takes — items must
   * enter bindrjs through a bound array or their template region never evaluates),
   * drop tiles whose camera vanished, keep zones fresh. Rebuilds the groups only on
   * a structural change (the poll runs every 15s). */
  private syncVisionTiles(cameras: VisionCameraStatus[]) {
    this.lastCameras = cameras;
    if (!this.mounted) return;
    const current: Device[] = this.bind.devices || [];
    const wanted = new Map(cameras.map((camera) => [camera.id, camera]));
    let changed = false;

    // Keep everything except synthetic tiles whose camera left the vision roster.
    const next = current.filter((device) => {
      const keep = !device.visionOnly || wanted.has(device.id);
      if (!keep) changed = true;
      return keep;
    });
    for (const status of cameras) {
      const existing = next.find((device) => device.id === status.id);
      if (existing) {
        if (existing.visionOnly && existing.zone !== status.zone) {
          existing.zone = status.zone;
          existing.name = camDisplayName(status);
          changed = true;
        }
        continue; // hub roster wins on id clash
      }
      next.push(decorateDevice({
        id: status.id,
        deviceCategory: "camera",
        name: camDisplayName(status),
        zone: status.zone,
        manual: false,
        value: null,
        type: "boolean",
        operationalRanges: [],
        visionOnly: true,
      } as unknown as Device));
      changed = true;
    }
    if (changed) {
      // Whole-array reassignment (never push into the bound array) — the only
      // add-an-item path bindrjs re-renders reliably (DESIGN.md §7).
      this.bind.devices = next;
      this.assignGroups();
    }
  }

  /** Fetch each ONVIF-capable camera's control summary once (hub /camera/:id proxy):
   * which controls to draw + its saved views + imaging values. Retries next poll on
   * failure (camera may have been rebooting). */
  private fetchCamControls(cameras: VisionCameraStatus[]) {
    for (const status of cameras) {
      if (!status.onvif || this.camCtlRequested.has(status.id)) continue;
      this.camCtlRequested.add(status.id);
      fetchCameraControls(status.id).then((ctl) => {
        if (ctl) {
          this.camControls[status.id] = ctl;
          this.applyOccupancy();
        } else {
          this.camCtlRequested.delete(status.id);
        }
      });
    }
  }

  /** The RENDERED reference for each device — the entry inside `bind.groups`,
   * which is the proxy layer the tile templates actually read through. Leaf
   * writes MUST go through this layer: writes through the flat `bind.devices`
   * layer update the shared data but empirically do not re-render the grouped
   * tiles (they only reliably subscribe to the groups-layer paths — the old code
   * never noticed because every tick rebuilt the whole groups tree). Falls back
   * to the flat entry for devices currently filtered out of the groups (data
   * stays fresh; the next rebuild renders it). */
  private renderedDevices(): Device[] {
    const seen = new Map<string, Device>();
    (this.bind.groups || []).forEach((group) =>
      (group.devices || []).forEach((device) => {
        if (!seen.has(device.id)) seen.set(device.id, device);
      }),
    );
    (this.bind.devices || []).forEach((device) => {
      if (!seen.has(device.id)) seen.set(device.id, device);
    });
    return [...seen.values()];
  }

  /** Every tile with a live view — `camera` nodes (hub-declared + vision-only) plus
   * camera-equipped satellites — so occupancy/health enrichment reaches them all.
   * Satellites carry no ONVIF caps, so the PTZ/imaging fields stay false for them. */
  private cameraTiles(): Device[] {
    return this.renderedDevices().filter(hasCamView);
  }

  private findCamera(deviceId: string): Device | undefined {
    return this.cameraTiles().find((device) => device.id === deviceId);
  }

  /** Open the camera tune overlay (saved views + image). Fetches the control summary
   * on demand if the lazy poll hasn't landed yet. */
  private async openCamTune(device: Device) {
    let ctl = this.camControls[device.id];
    if (!ctl) {
      ctl = (await fetchCameraControls(device.id)) || undefined as any;
      if (ctl) this.camControls[device.id] = ctl;
    }
    if (!ctl || !ctl.onvif) {
      showToaster({ message: "Esta cámara no tiene controles remotos", from: "bottom", timer: 2000 });
      return;
    }
    openCameraControls({ target: this.tileEl(device.id) }, device, ctl, (camId, fresh) => {
      this.camControls[camId] = fresh;
      this.applyOccupancy();
    });
  }

  /** Push the latest per-zone occupancy + worker health + ONVIF control state onto
   * each camera tile (hub-declared and vision-only alike). Every write is guarded
   * on change — bindrjs runs the full pipeline on identical writes, and this used
   * to rewrite ~10 fields per camera per poll regardless (audit D4/D19). */
  private applyOccupancy() {
    if (!this.mounted) return;
    this.cameraTiles().forEach((device) => {
      const put = <Key extends keyof Device>(key: Key, val: Device[Key]) => {
        if (device[key] !== val) device[key] = val;
      };
      put("who", summariseOccupants(this.zoneOccupants[device.zone || "_"]));
      const health = summariseCamHealth(this.camStatus[device.id]);
      put("camHealth", health.text);
      // Single token — bindrjs :class add/removes ONE class (multi-word throws in
      // DOMTokenList.add and aborts the whole rebind pass, blanking the tile).
      put("camHealthClass", `cam-health--${health.state}`);
      put("camHealthTitle", health.title);
      // Which controls the tile draws (fixed cams: no D-pad; ESP32-CAMs: nothing).
      // Order matters: presets BEFORE the ptz flag — flipping `ptz` re-renders the
      // control bar immediately and its :foreach must already have a real array.
      const caps = this.camControls[device.id]?.onvif ?? this.camStatus[device.id]?.onvif ?? null;
      const presets = this.camControls[device.id]?.presets || device.presets || [];
      if (JSON.stringify(device.presets) !== JSON.stringify(presets)) {
        device.presets = plainData(presets);
      }
      if (JSON.stringify(device.onvifCaps) !== JSON.stringify(caps)) {
        device.onvifCaps = plainData(caps);
      }
      put("ptz", !!caps?.ptz);
      put("imagingCaps", !!caps?.imaging);
      // Only the IP-cam fleet archives footage → only they get a Recordings entry point.
      put("records", !!this.camStatus[device.id]?.records);
      // Privacy mode: gates the tile's stream <img> off and lights the toggle.
      put("privacy", !!this.camStatus[device.id]?.privacy);
      put("privacyClass", device.privacy ? "cam-priv--on" : "cam-priv--off");
    });
    this.refreshSentences();
  }

  /** Flip a camera's privacy mode (stop/resume streaming + recording + perception).
   * Optimistic — the tile flips instantly; reverts with a toast if the hub/vision
   * call fails. The worker-status poll keeps it honest afterwards. */
  private toggleCamPrivacy(device: Device) {
    const next = !device.privacy;
    const paint = (on: boolean) => {
      device.privacy = on;
      device.privacyClass = on ? "cam-priv--on" : "cam-priv--off";
      if (this.camStatus[device.id]) this.camStatus[device.id].privacy = on;
      this.applyOccupancy();
    };
    paint(next);
    cameraSetPrivacy(device.id, next).then((result) => {
      if (result) return;
      paint(!next);
      showToaster({
        message: next ? "No se pudo activar la privacidad" : "No se pudo reanudar la cámara",
        from: "bottom",
        timer: 2500,
      });
    });
  }

  /** Resolve a (deviceId, channelKey) pair to the live RENDERED device + channel
   * (writes through the groups layer so the tile repaints — see renderedDevices). */
  private find(deviceId: string, channelKey: string): { device: Device; channel: Channel } | null {
    const device = this.renderedDevices().find((device) => device.id === deviceId);
    const channel = device?.channels?.find((channel) => channel.key === channelKey);
    return device && channel ? { device, channel } : null;
  }

  /** The single channel-addressed write path: optimistically fold the value into
   * the blob + re-decorate, post {id, channel, value}, and revert on failure. */
  private writeChannel(device: Device, channel: Channel, value: boolean | number) {
    // Silence the live-motion flare for the echo of our OWN write — the hub
    // broadcasts every dashboard action back over WS, and you don't announce a
    // change to the person who just made it (live-motion.ts).
    markSelfWrite(device.id);
    // Plain snapshot: `device.value` is a bind proxy; re-assigning it verbatim on
    // revert would make bindrjs re-wrap its own proxy (audit L1).
    const previous = plainData(device.value);
    device.value = withChannelValue(device.deviceCategory, device.value, channel.key, value);
    decorateDevice(device);
    this.refreshSummaries();

    setServerChannel(device.id, channel.key, value)
      .then(({ success }) => {
        if (!success) this.revertChannel(device, previous, "Algo salió mal");
      })
      .catch(() => this.revertChannel(device, previous, "No se pudo conectar con el dispositivo"));
  }

  private revertChannel(device: Device, previous: any, message: string) {
    if (!this.mounted) return;
    device.value = previous;
    decorateDevice(device);
    this.refreshSummaries();
    showToaster({ message, from: "bottom", timer: 2000 });
  }

  // Anchor element used to position the detail overlay for tiles without a
  // dedicated edit affordance (blinds / camera open it on tap). Tiles now live inside
  // collapsible zone sections (DOM order ≠ flat `devices` order), so we locate by the
  // tile's own id rather than indexing the flat array.
  private tileEl(deviceId: string): HTMLElement {
    return (document.getElementById(`tile-${deviceId}`) as HTMLElement)
      || (document.getElementById("devices") as HTMLElement);
  }

  /** Per-device leaf patch (bus `device:update` — emitted by ws-handler after the
   * store merge). `updatedDevice` is the STORE's object: copy values off it as
   * plain clones, never the objects themselves (audit D1). A device the bind
   * doesn't know yet (declare race) falls back to the full rebuild. */
  private onDeviceUpdate(updatedDevice: Device) {
    if (!this.mounted) return;
    const device = this.renderedDevices().find((device) => device.id === updatedDevice.id);
    if (!device) {
      this.rebuildFromStore(store.get("devices") || []);
      return;
    }
    const zoneChanged = updatedDevice.zone != null && updatedDevice.zone !== device.zone;
    device.value = plainData(updatedDevice.value);
    if (device.manual !== updatedDevice.manual) device.manual = updatedDevice.manual;
    if (device.name !== updatedDevice.name) device.name = updatedDevice.name;
    device.zone = updatedDevice.zone ?? device.zone;
    device.operationalRanges = plainData(updatedDevice.operationalRanges);
    decorateDevice(device);
    // A zone/name change reshuffles which section the tile belongs to → rebuild;
    // otherwise the in-place leaf patch above already repainted the tile, so just
    // refresh the header counts.
    if (zoneChanged) this.assignGroups();
    else this.refreshSummaries();
    if (device.deviceCategory === "camera") this.applyOccupancy();
  }
}

export const DevicesTab = new DevicesTabClass(DevicesService);
