/** How a sensor reads on its room-card chip. */
import { batteryGlance } from "../../../utils/battery";
import { Sensor } from "../sensors/sensors.model";
import { isPlainObject, titleCaseKey } from "./channels";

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
