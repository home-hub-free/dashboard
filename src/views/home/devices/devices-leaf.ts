/** Leaf updates of the devices view: one row, chip or tile brought up to date in place, written only where it changed. */
import { plainData } from "../../../core/plain-data";
import { Sensor } from "../sensors/sensors.model";
import { decorateDevice } from "./device-tile";
import { Device, DeviceGroup } from "./devices.model";
import { countLightsOn, groupSummary, UNASSIGNED, zoneEnv } from "./rooms";
import { decorateSensor } from "./sensor-chip";

/** Whether a sensor chip shows what the store's sensor now says. */
function chipIsStale(chip: Sensor, source: Sensor): boolean {
  return JSON.stringify(chip.value) !== JSON.stringify(source.value) ||
    chip.acc !== source.acc ||
    chip.battery !== source.battery ||
    chip.chargerFault !== source.chargerFault;
}

/** A room header's ambient glance (reading + motion lamp). */
function refreshEnv(group: DeviceGroup, sensors: Sensor[]) {
  const env = zoneEnv(sensors, group.key);
  if (group.envReading !== env.reading) group.envReading = env.reading;
  if (group.envAcc !== env.acc) group.envAcc = env.acc;
  if (group.envHumidity !== env.humidity) group.envHumidity = env.humidity;
  if (group.envMotion !== env.motion) group.envMotion = env.motion;
  const presence = env.motion === null ? "" : env.motion ? "Hay alguien" : "No hay nadie";
  if (group.presenceText !== presence) group.presenceText = presence;
}

/** A room's sensor chips and its header's ambient glance, from the store's sensors. */
export function refreshRoom(group: DeviceGroup, sensors: Sensor[]) {
  group.sensors?.forEach((chip) => {
    const source = sensors.find((sensor) => sensor.id === chip.id);
    if (!source || !chipIsStale(chip, source)) return;
    chip.value = plainData(source.value);
    chip.acc = source.acc;
    chip.battery = source.battery;
    chip.chargerFault = source.chargerFault;
    decorateSensor(chip);
  });
  if (group.kind === "zone" && group.key !== UNASSIGNED) refreshEnv(group, sensors);
}

/** A room's header summary and its lights-on count. */
export function refreshSummary(group: DeviceGroup) {
  const summary = group.devices.length ? groupSummary(group.kind, group.devices) : "";
  if (group.summary !== summary) group.summary = summary;
  // Leaf mutation: the header lamp / "Lights off" affordance track via
  // :class bindings (class bindings re-evaluate on leaf ticks; :if doesn't).
  const lightsOn = countLightsOn(group.devices);
  if (group.lightsOn !== lightsOn) group.lightsOn = lightsOn;
}

/** Bring a bound device up to date with the store's. `updated` is the STORE's object:
 * copy values off it as plain clones, never the objects themselves (audit D1). */
export function patchDevice(device: Device, updated: Device) {
  device.value = plainData(updated.value);
  if (device.manual !== updated.manual) device.manual = updated.manual;
  if (device.name !== updated.name) device.name = updated.name;
  device.zone = updated.zone ?? device.zone;
  device.operationalRanges = plainData(updated.operationalRanges);
  decorateDevice(device);
}
