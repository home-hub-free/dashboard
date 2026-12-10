// What the builder offers to pick from: the devices a rutina may act on, their automatable
// channels, the sensors, and the empty state a new session starts from.

import { Device } from "../../home/devices/devices.model";
import { Sensor } from "../../home/sensors/sensors.model";
import { Channel, deviceChannels } from "../../home/devices/channels";
import { categoryLabel, channelName } from "./sentence-words";
import { CAChannelOption, CASensorOption, CATargetOption, CreateAutomationState } from "./create-automation.model";

// ---------------------------------------------------------------------------
// Target/sensor labeling (D4) — actuatable-only targets, "Name — zone (category)" ONLY when
// the name is ambiguous within the filtered list; sensors always "Name — zone".
// ---------------------------------------------------------------------------

/** The channels an automation may set on a device: every writable non-sensor
 * channel — EXCEPT the voice satellite, whose only automatable channel is the
 * master sleep-sounds toggle (locked decision 4; volume/mic/eco/flip are things a
 * person sets on the bocina, not something a rutina should flip behind their back,
 * and a pre-noise satellite has nothing automatable — SATELLITE_SLEEP_SOUNDS 6.9).
 * A device with nothing here is never offered as a target (buildTargetOptions), and
 * the builder always NAMES the channel it sets (`channelNamed`), so a bocina reads
 * «Sonidos para dormir: Encender / Apagar», never a bare «Encender / Apagar». */
export function automatableChannels(device: Device): CAChannelOption[] {
  if (device.deviceCategory === "camera") return [];
  let channels: Channel[] = deviceChannels(device).filter((channel) => channel.writable && channel.role !== "sensor" && channel.kind !== "enum");
  if (device.deviceCategory === "voice-satellite") {
    channels = device.value?.noise !== undefined ? channels.filter((channel) => channel.key === "noise") : [];
  }
  return channels.map((channel) => ({
    key: channel.key,
    label: channelName(channel.key) || channel.label,
    kind: channel.kind as "boolean" | "number",
    unit: channel.unit === "C" ? "°C" : channel.unit ?? "",
    min: channel.min,
    max: channel.max,
  }));
}

/** Below this many targets the plain <select> is fine; above it, a type-to-narrow box. */
export const SHOW_TARGET_FILTER_AT = 12;

/** "cuarto cocina" / "sin cuarto" — the room half of a picker label. */
const roomLabel = (zone: string | undefined): string => ((zone || "").trim() ? `cuarto ${(zone || "").trim()}` : "sin cuarto");

export function buildTargetOptions(devices: Device[]): CATargetOption[] {
  const eligible = devices.filter((device) => automatableChannels(device).length > 0);
  const nameCounts = new Map<string, number>();
  eligible.forEach((device) => nameCounts.set(device.name, (nameCounts.get(device.name) || 0) + 1));
  return eligible.map((device) => {
    const ambiguous = (nameCounts.get(device.name) || 0) > 1;
    const room = roomLabel(device.zone);
    const label = ambiguous
      ? `${device.name} · ${room} (${categoryLabel(device.deviceCategory)})`
      : `${device.name} · ${room}`;
    return { device, label };
  });
}

export function buildSensorOptions(sensors: Sensor[]): CASensorOption[] {
  // A who-is-home sensor («Ana en casa») belongs to no room: its name says it all.
  return sensors.map((sensor) => ({ sensor, label: sensor.sensorType === "home" ? sensor.name : `${sensor.name} · ${roomLabel(sensor.zone)}` }));
}

/** Point the «Hacer» step at one of the picked device's channels (or at none). */
export function applyChannel(state: CreateAutomationState, key: string | undefined): void {
  const ch = key ? state.channelOptions.find((option) => option.key === key) : undefined;
  state.valueToSet = ch?.key;
  state.channelKind = ch?.kind ?? null;
  state.channelLabel = ch?.label ?? "";
  state.channelNamed = !!ch && ch.key !== "power" && ch.key !== "value";
  state.channelUnit = ch?.unit ?? "";
  state.channelMin = ch?.min ?? 0;
  state.channelMax = ch?.max ?? 100;
}

export function emptyCreateAutomationState(devices: Device[], sensors: Sensor[]): CreateAutomationState {
  const allTargets = buildTargetOptions(devices);
  return {
    allTargets,
    targets: allTargets,
    targetFilter: "",
    sensorOptions: buildSensorOptions(sensors),

    triggerMode: null,
    sensor: null,
    time: "08:00",
    sensorBool: null,
    valueToCheck: null,
    comparison: "higher-than", // D9
    threshold: "",

    device: null,
    channelOptions: [],
    valueToSet: undefined,
    channelKind: null,
    channelLabel: "",
    channelNamed: false,
    channelUnit: "",
    channelMin: 0,
    channelMax: 100,
    setTo: null,

    guardType: "none",
    timeOp: null,
    timeFrom: "08:00",
    timeTo: "09:00",
    dow: null,

    arms: [],
    editingIndex: null,
    saving: false,
    editId: null,
    editEnabled: true,
  };
}
