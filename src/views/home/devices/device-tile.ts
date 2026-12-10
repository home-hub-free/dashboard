/** How a device reads on its tile: which widget draws each channel, the tile's size, icon and status line. */
import { visionStreamUrl } from "../../../utils/server-handler";
import { Channel, deviceChannels, isKnownCategory } from "./channels";
import { Device } from "./devices.model";
import { printerActive, printerStatusLine } from "./printer.service";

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
export function sortTiles(devices: Device[]): Device[] {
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

type Put = <Key extends keyof Device>(key: Key, val: Device[Key]) => void;

const isLit = (channel: Channel) => (channel.kind === "boolean" ? channel.value === true : (channel.value as number) > 0);

/** Which widget draws a channel on the tile. */
function controlOf(channel: Channel, soleActuator: boolean): Channel["control"] {
  if (channel.role === "sensor") return "readout";
  if (channel.kind === "enum") return "readout";
  // A boolean setting is a switch, not a stepper (the stepper only makes sense
  // for a number — it was the cooler's target; a custom device may declare
  // boolean settings like "auto mode").
  if (channel.role === "setting") return channel.kind === "boolean" ? "chip" : "stepper";
  if (channel.kind === "boolean") return soleActuator ? "none" : "chip";
  // Number actuator (dimmable brightness): the slider is on the tile only
  // while the light is ON — it's the live "how bright" control. Off, the tile
  // is just the switch (tap restores the last level); setting a level while
  // off lives in the detail sheet.
  return channel.precision || (channel.value as number) <= 0 ? "none" : "slider";
}

/** Satellite tile = the glance + the one immediate control: the mic chip
 * (privacy). Volume / camera flip / eco / battery are occasional or set-once —
 * they live in the detail sheet's Controls section (control: "none" here). */
function satelliteControls(channels: Channel[]) {
  channels.forEach((channel) => {
    channel.control = channel.key === "mic" ? "chip" : "none";
  });
}

/** Cooler: the tile is glanceable, not exhaustive — one hero readout (room temp,
 * with the setpoint as its label) plus the fan/water chips. The outlet-air temp
 * (unit-temp — the air blowing out of the unit) and the target stepper are
 * demoted to the detail overlay, which already carries both. */
function coolerControls(device: Device, channels: Channel[]) {
  const target = Number((device.value ?? {}).target);
  channels.forEach((channel) => {
    if (channel.key === "unit-temp" || channel.key === "target") channel.control = "none";
    if (channel.key === "room-temp" && Number.isFinite(target)) channel.label = `deseada ${Math.round(target)}°`;
  });
}

/** Printer: nozzle + bed readouts always (each labelled with its target while
 * heating), the progress % only while a job is on — it is the hero then. */
function printerControls(device: Device, channels: Channel[]) {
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

const CATEGORY_CONTROLS: { [category: string]: (device: Device, channels: Channel[]) => void } = {
  "voice-satellite": (_device, channels) => satelliteControls(channels),
  "evap-cooler": coolerControls,
  printer: printerControls,
};

/** Channels the firmware only reports when the board has the part: the blob key is
 * absent until the first report (battery: -1 means "slot empty"; flip: audio-only
 * satellites never report it; eco and noise: older firmware does not). */
const WHEN_REPORTED = ["flip", "eco", "noise"];

function isReported(device: Device, channel: Channel): boolean {
  const value = device.value ?? {};
  if (channel.key === "battery") return (value.battery ?? -1) >= 0;
  if (WHEN_REPORTED.includes(channel.key)) return value[channel.key] !== undefined;
  return true;
}

/** Size is earned by content. Known categories keep their tuned tier; a custom
 * device is sized from its channel shape — one switch/level = a compact plate,
 * three or more live controls/readouts = a wide band like the cooler. */
function sizeTile(device: Device, actuators: Channel[], put: Put) {
  const live = (device.channels || []).filter((channel) => channel.control !== "none");
  const generic = !isKnownCategory(device.deviceCategory) && !hasCamView(device);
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
}

/** Camera live view comes from the vision-service (annotated MJPEG), never the cam
 * directly nor a relayed blob (§3.2/§6). `who` is filled by the occupancy poller.
 * A camera-equipped satellite gets the identical view (same vision-service worker,
 * keyed by device id) stacked above its normal audio/battery controls. */
function cameraFields(device: Device, put: Put) {
  put("hasCamView", hasCamView(device));
  if (!device.hasCamView) return;
  put("streamUrl", visionStreamUrl(device.id));
  // The control-bar :foreach must never see undefined — bindrjs renders the
  // region the instant `ptz` flips true, before the controls fetch lands.
  if (!device.presets) device.presets = [];
  // Privacy fields must be concrete before first render (:class needs ONE real
  // token); the occupancy poll + the toggle keep them fresh afterwards.
  put("privacy", !!device.privacy);
  put("privacyClass", device.privacy ? "cam-priv--on" : "cam-priv--off");
}

/** Whether it is on, its icon, its status line, and whether the tile has a power switch. */
function stateFields(device: Device, actuators: Channel[], put: Put) {
  put(
    "isOn",
    device.deviceCategory === "printer" ? printerActive((device.value ?? {}).state) : actuators.some(isLit),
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
    actuators.length === 1 && !actuators[0].precision &&
      !["evap-cooler", "printer", "camera", "blinds", "voice-satellite"].includes(device.deviceCategory),
  );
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
export function decorateDevice(device: Device): Device {
  const put: Put = (key, val) => {
    if (device[key] !== val) device[key] = val;
  };
  const channels = deviceChannels(device);
  const actuators = channels.filter((channel) => channel.role === "actuator");
  channels.forEach((channel) => {
    channel.control = controlOf(channel, actuators.length === 1);
  });
  CATEGORY_CONTROLS[device.deviceCategory]?.(device, channels);
  device.channels = channels.filter((channel) => isReported(device, channel));
  sizeTile(device, actuators, put);
  cameraFields(device, put);
  stateFields(device, actuators, put);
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
