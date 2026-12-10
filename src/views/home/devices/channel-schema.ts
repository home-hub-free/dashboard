/** What channels each device category has: the static specs, no values (see channels.ts). */
import type { ChannelSpec } from "./channels";

export const PCT = { min: 0, max: 100, step: 1 };

const POWER_CHANNELS: ChannelSpec[] = [{ key: "power", role: "actuator", kind: "boolean", writable: true }];

const DIMMABLE_LIGHT_CHANNELS: ChannelSpec[] = [
  { key: "brightness", role: "actuator", kind: "number", unit: "%", range: PCT, writable: true },
];

const BLINDS_CHANNELS: ChannelSpec[] = [
  { key: "position", role: "actuator", kind: "number", unit: "%", range: PCT, writable: true, precision: true },
];

const CAMERA_CHANNELS: ChannelSpec[] = [];

// PIR + relay combo board (mirrors server channels.ts).
const PRESENCE_RELAY_CHANNELS: ChannelSpec[] = [
  { key: "presence", role: "sensor", kind: "boolean", writable: false },
  { key: "relay", role: "actuator", kind: "boolean", writable: true },
];

const EVAP_COOLER_CHANNELS: ChannelSpec[] = [
  { key: "fan", role: "actuator", kind: "boolean", writable: true },
  { key: "water", role: "actuator", kind: "boolean", writable: true },
  { key: "target", role: "setting", kind: "number", unit: "C", range: { min: 16, max: 30, step: 1 }, writable: true },
  { key: "room-temp", role: "sensor", kind: "number", unit: "C", writable: false },
  { key: "unit-temp", role: "sensor", kind: "number", unit: "C", writable: false },
];

// Catalina's room speaker/mic — both `setting`s (never latch the manual lock), the
// device owns the values (NVS-persisted; keep in lockstep with server channels.ts).
const VOICE_SATELLITE_CHANNELS: ChannelSpec[] = [
  { key: "volume", role: "setting", kind: "number", unit: "%", range: PCT, writable: true, precision: true },
  { key: "mic", role: "setting", kind: "boolean", writable: true, precision: true },
  // Camera 180° rotation — the board mounts its DVP connector opposite the
  // ESP32-CAM's, so a naturally-ribboned module films upside down. Only
  // camera-equipped units report the key; decorateDevice drops the chip when
  // the value blob doesn't carry it (audio-only satellites).
  { key: "flip", role: "setting", kind: "boolean", writable: true, precision: true },
  // Presence power-save: with the zone's presence sensors reporting it empty
  // (hub-side grace-debounced), the satellite sheds camera/mic/WiFi/CPU draw.
  // This is the enable switch; the hub pushes live occupancy separately.
  { key: "eco", role: "setting", kind: "boolean", writable: true, precision: true },
  // Master sleep-sound toggle (docs/plans/SATELLITE_SLEEP_SOUNDS.md). `setting`,
  // not `actuator`, on purpose (R2): an actuator-role dashboard write latches the
  // `manual` lock (device-write-policy.ts on the hub), which would freeze the
  // node's OWN noise automations — an effect arming this toggle would immediately
  // disable itself. The layer mix (which layers are on, at what level) is
  // deliberately NOT a channel (R3) — it rides its own curation route,
  // POST /device-noise-mix, the same family as /device-blinds-configure.
  { key: "noise", role: "setting", kind: "boolean", writable: true, precision: true },
  // Battery % self-reported by the board (VBAT divider). No range: -1 means
  // "no battery plugged" — decorateDevice drops the readout entirely then.
  { key: "battery", role: "sensor", kind: "number", unit: "%", writable: false },
];

// 3D printer node (printer-node on a Pi). Read-only glance channels off its
// value blob; every action (print, pause, cancel, files) lives in the printer
// sheet (printer.service.ts), which talks to the hub's /printer/:id routes.
const PRINTER_CHANNELS: ChannelSpec[] = [
  { key: "progress", role: "sensor", kind: "number", unit: "%", writable: false },
  { key: "nozzle", role: "sensor", kind: "number", unit: "C", writable: false },
  { key: "bed", role: "sensor", kind: "number", unit: "C", writable: false },
];

const CATEGORY_CHANNELS = new Map<string, ChannelSpec[]>([
  ["light", POWER_CHANNELS],
  ["door", POWER_CHANNELS],
  ["dimmable-light", DIMMABLE_LIGHT_CHANNELS],
  ["blinds", BLINDS_CHANNELS],
  ["camera", CAMERA_CHANNELS],
  ["presence-relay", PRESENCE_RELAY_CHANNELS],
  ["evap-cooler", EVAP_COOLER_CHANNELS],
  ["voice-satellite", VOICE_SATELLITE_CHANNELS],
  ["printer", PRINTER_CHANNELS],
]);

/** The static channel schema for a device category — kept in lockstep with the
 * server's channels.ts. Returns null for unknown categories. */
export function channelSchema(category: string | undefined): ChannelSpec[] | null {
  const channels = category === undefined ? undefined : CATEGORY_CHANNELS.get(category);
  return channels ? channels.map((channel) => ({ ...channel })) : null;
}
