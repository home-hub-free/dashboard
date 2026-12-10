// Client-side channel projection (see ../../../../docs/DATA_CONTRACTS.md
// in the server repo). Mirrors the server's channelSchema/deviceToChannels so the
// dashboard can render every device generically from its channels — boolean
// actuator → toggle, number actuator → slider, number setting → stepper, sensor →
// readout — instead of hard-coding a layout per category. A device that does not
// self-describe channels gets them derived them here from category + value (the same
// way the server's projection does).

import { channelSchema, PCT } from "./channel-schema";
import { Device } from "./devices.model";

export type ChannelRole = "actuator" | "sensor" | "setting";
export type ChannelKind = "boolean" | "number" | "enum";

export interface ChannelSpec {
  key: string;
  role: ChannelRole;
  kind: ChannelKind;
  unit?: string;
  range?: { min: number; max: number; step?: number };
  writable: boolean;
  /** Device owns this value (blinds position) — controlled via the detail overlay. */
  precision?: boolean;
  /** Declared display label / iconoir class (a self-describing device may ship them). */
  label?: string;
  icon?: string;
}

/** A channel spec with its live value and pre-computed display fields the template
 * renders directly (so the HTML stays logic-free). */
export interface Channel extends ChannelSpec {
  /** Owning device id — carried on the channel so template handlers can pass it
   * without referencing the loop's `device` var (bindrjs won't substitute a loop
   * var followed by a comma; property access like `channel.deviceId` is safe). */
  deviceId: string;
  value: boolean | number;
  /** Human label, e.g. "Fan", "Brightness", "Room". */
  label: string;
  /** Formatted reading for readouts/steppers, e.g. "23.5°", "80%". */
  display: string;
  /** iconoir class for the channel's chip/readout. */
  icon: string;
  min: number;
  max: number;
  step: number;
  /** Which widget renders this channel (decided per device in decorateDevice, so
   * the template just switches on it): chip toggle, slider, stepper, sensor
   * readout, or none (handled by the whole-tile tap / tile status). */
  control: "chip" | "slider" | "stepper" | "readout" | "none";
}

const LABELS: { [key: string]: string } = {
  power: "Encendido",
  brightness: "Brillo",
  position: "Apertura",
  fan: "Ventilador",
  water: "Bomba de agua",
  target: "Temperatura deseada",
  "room-temp": "Cuarto",
  "unit-temp": "Aire de salida", // the probe sits at the unit's outlet — supply air, NOT outdoor temp
  volume: "Volumen",
  mic: "Micrófono",
  flip: "Girar cámara",
  eco: "Modo eco",
  noise: "Sonidos para dormir",
  battery: "Batería",
  presence: "Presencia",
  relay: "Relevador",
  value: "Estado",
  progress: "Avance",
  nozzle: "Boquilla",
  bed: "Cama",
};

const ICONS: { [key: string]: string } = {
  power: "iconoir-light-bulb-on",
  brightness: "iconoir-sun-light",
  position: "iconoir-windows",
  fan: "iconoir-wind",
  water: "iconoir-droplet",
  target: "iconoir-home-temperature-in",
  "room-temp": "iconoir-temperature-high",
  "unit-temp": "iconoir-air-conditioner", // air blowing out of the unit (outlet), not an outdoor reading
  volume: "iconoir-sound-high",
  mic: "iconoir-mic",
  flip: "iconoir-flip",
  eco: "iconoir-leaf",
  battery: "iconoir-battery-50", // level-accurate icon assigned in decorateDevice
  presence: "iconoir-running",
  relay: "iconoir-switch-on",
  value: "iconoir-circle",
  progress: "iconoir-percentage",
  nozzle: "iconoir-fire-flame",
  bed: "iconoir-square",
};

function toBoolean(value: any): boolean {
  return value === true || value === 1 || value === "true" || value === "1";
}
function toNumber(value: any): number {
  const number = typeof value === "boolean" ? (value ? 1 : 0) : Number(value);
  return Number.isFinite(number) ? number : 0;
}

/** A plain `{...}` value blob (not null, not an array). */
export function isPlainObject(value: any): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The value blob is keyed per channel: a known blob category OR any device whose
 * live value is an object (a custom-built multi-channel device). Mirrors the hub's
 * `isObjectBlobValue` so optimistic writes fold exactly like the server does. */
export function isObjectBlob(category: string | undefined, value: any): boolean {
  return (
    category === "evap-cooler" || category === "voice-satellite" || category === "presence-relay" || isPlainObject(value)
  );
}

/** "soil-moisture" → "Soil Moisture" — the label for a channel key no table knows. */
export function titleCaseKey(key: string): string {
  return key
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** Normalize a hub-declared channel spec (a custom device's own `channels[]`,
 * forwarded verbatim by the hub) into the shape the tile renders from. Tolerates a
 * minimal declaration: `{key}` alone becomes a boolean/number actuator by the
 * live value's type; `writable:false` or `role:"sensor"` makes it a readout. */
function normalizeSpec(raw: any, value: any): ChannelSpec | null {
  if (!raw || typeof raw.key !== "string" || !raw.key) return null;
  const live = isPlainObject(value) ? value[raw.key] : value;
  const kind: ChannelKind =
    raw.kind === "boolean" || raw.kind === "number" || raw.kind === "enum"
      ? raw.kind
      : typeof live === "boolean"
        ? "boolean"
        : "number";
  const writable = raw.writable !== undefined ? !!raw.writable : raw.role !== "sensor";
  const role: ChannelRole =
    raw.role === "actuator" || raw.role === "sensor" || raw.role === "setting" ? raw.role : writable ? "actuator" : "sensor";
  return {
    key: raw.key,
    role,
    kind,
    writable,
    ...(raw.unit ? { unit: String(raw.unit) } : {}),
    ...(raw.range && Number.isFinite(Number(raw.range.min)) && Number.isFinite(Number(raw.range.max))
      ? { range: { min: Number(raw.range.min), max: Number(raw.range.max), step: Number(raw.range.step) || 1 } }
      : {}),
    ...(raw.options ? { options: raw.options } : {}),
    ...(raw.precision ? { precision: true } : {}),
    ...(raw.label ? { label: String(raw.label) } : {}),
    ...(raw.icon ? { icon: String(raw.icon) } : {}),
  };
}

/** Last resort for a device with no schema anywhere: read the channels off the
 * value's shape. A scalar is one switch/level; a blob is one channel per scalar
 * key — booleans as switches, numbers as readouts (we can't know a number is a
 * setpoint without the device saying so). */
function inferSpecs(value: any): ChannelSpec[] {
  if (isPlainObject(value)) {
    return Object.entries(value)
      .filter(([, value]) => value !== null && value !== undefined && typeof value !== "object")
      .map(([key, value]) =>
        typeof value === "boolean"
          ? { key, role: "actuator" as const, kind: "boolean" as const, writable: true }
          : { key, role: "sensor" as const, kind: "number" as const, writable: false },
      );
  }
  if (typeof value === "boolean") return [{ key: "value", role: "actuator", kind: "boolean", writable: true }];
  return [{ key: "value", role: "actuator", kind: "number", range: PCT, writable: true }];
}

/**
 * The effective channel specs for a device, in priority order:
 *  1. the device's OWN declared schema (hub `channelAware` + `channels[]`) — a
 *     custom build describes itself once in firmware and the tile just works;
 *  2. the dashboard's hard-coded schema for a known category (keeps every tuned
 *     behaviour for the existing fleet);
 *  3. the hub-synthesized `channels[]` it forwards for the category, if any;
 *  4. channels inferred from the value's shape.
 * Never returns null — camera stays [] by schema.
 */
export function specsFor(device: Device): ChannelSpec[] {
  const declared = Array.isArray(device.channels) ? device.channels : [];
  const normalizedDeclared = declared.map((channel) => normalizeSpec(channel, device.value)).filter((channel): channel is ChannelSpec => !!channel);
  if (device.channelAware && normalizedDeclared.length) return normalizedDeclared;
  const known = channelSchema(device.deviceCategory);
  if (known) return known;
  if (normalizedDeclared.length) return normalizedDeclared;
  return inferSpecs(device.value);
}

/** Whether the dashboard has a tuned, hard-coded layout for this category. */
export function isKnownCategory(category: string | undefined): boolean {
  return channelSchema(category) !== null;
}

/** Read one channel's live value out of a device's value blob. */
function readChannelValue(category: string | undefined, spec: ChannelSpec, value: any): boolean | number {
  let raw: any;
  if (isObjectBlob(category, value)) {
    raw = (value ?? {})[spec.key];
  } else {
    raw = value;
  }
  return spec.kind === "boolean" ? toBoolean(raw) : toNumber(raw);
}

/** Format a channel value for display (units, rounding). */
function formatValue(spec: ChannelSpec, value: boolean | number): string {
  if (spec.kind === "boolean") return value ? "Encendido" : "Apagado";
  const number = value as number;
  if (spec.unit === "C") return `${number.toFixed(1)}°`;
  if (spec.unit === "%") return `${Math.round(number)}%`;
  const rounded = Number.isInteger(number) ? String(number) : number.toFixed(1);
  return spec.unit ? `${rounded} ${spec.unit}` : rounded;
}

/** Project a device into its live, display-ready channels. Camera (and any
 * unknown category) yields []. */
export function deviceChannels(device: Device): Channel[] {
  const specs = specsFor(device);
  return specs.map((spec) => {
    const value = readChannelValue(device.deviceCategory, spec, device.value);
    return {
      ...spec,
      deviceId: device.id,
      value,
      label: spec.label ?? LABELS[spec.key] ?? titleCaseKey(spec.key),
      display: formatValue(spec, value),
      icon: spec.icon ?? ICONS[spec.key] ?? (spec.role === "sensor" ? "iconoir-dashboard-speed" : "iconoir-switch-on"),
      min: spec.range?.min ?? 0,
      max: spec.range?.max ?? 100,
      step: spec.range?.step ?? 1,
      control: "none", // assigned per-device in decorateDevice
    };
  });
}

/** Write a channel value back into the device's value blob, returning the
 * new blob (mirrors the server's withChannelValue). Used for optimistic UI. */
export function withChannelValue(
  category: string | undefined,
  value: any,
  key: string,
  next: boolean | number,
): any {
  // Object-blob categories merge into the blob (mirrors the server's
  // isObjectBlobCategory) — replacing the whole value with the scalar briefly
  // wiped the satellite's sibling channels (mic/battery) until the WS echo.
  if (isObjectBlob(category, value)) {
    return { ...(value ?? {}), [key]: next };
  }
  return next;
}
