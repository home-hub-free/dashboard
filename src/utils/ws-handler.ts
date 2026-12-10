import io from "socket.io-client/dist/socket.io.js";
import { server } from "./server/base";
import { DeviceActions, SensorActions } from "../store/actions";
import { SensorsService } from "../views/home/sensors/sensors.service";
import { deviceChannels } from "../views/home/devices/channels";
import { syncState } from "./sync";
import { bus } from "../core/bus";
import { store } from "../store/store";
import {
  entranceTile,
  entranceChip,
  flareTile,
  reseatReadout,
  reseatChip,
  wasSelfWrite,
} from "./live-motion";

/** The cooler tile's one live on-plate number — its outlet/room air temperature.
 * Returns a stable comparable (or null for non-coolers) so the handler can tell a
 * genuine reading tick from an unrelated blob patch (manual lock, name, ranges). */
function coolerReadout(device: { deviceCategory?: string; value?: any } | undefined): string | null {
  if (!device || device.deviceCategory !== "evap-cooler") return null;
  const roomTemp = (device.value ?? {})["room-temp"];
  return roomTemp == null ? null : String(roomTemp);
}

/** Actuator-on state computed straight from the channel projection. The store's
 * objects are deliberately UNdecorated (display fields like `isOn` live only on
 * the plain clones each view binds — see devices.ts), so the flare logic derives
 * the on/off answer from the raw value itself. */
function isDeviceOn(device: { deviceCategory?: string } | undefined): boolean | undefined {
  if (!device) return undefined;
  const actuators = deviceChannels(device as any).filter((channel) => channel.role === "actuator");
  if (!actuators.length) return undefined;
  return actuators.some((channel) =>
    channel.kind === "boolean" ? channel.value === true : (channel.value as number) > 0,
  );
}

// `server` is a same-origin path prefix ("/api/") behind nginx (and via the Vite dev
// proxy), or an absolute URL when VITE_SERVER_URL is set for direct dev. Socket.IO reads
// its URL arg as a *namespace*, so for the relative case we pass the engine `path`
// explicitly (`/api/socket.io/` → nginx strips `/api` → the hub's default `/socket.io/`);
// for an absolute origin we connect to it with the default path.
const socket = /^https?:\/\//.test(server)
  ? io.connect(server, { path: "/socket.io/" })
  : io.connect({ path: `${server}socket.io/` });

export let socketId = '';

// The first `connect` is the initial boot connection — initial state is already
// loaded by main.ts, so we skip the resync. Every subsequent `connect` is a
// reconnect after a drop, where we MUST pull full state because WS deltas are
// incremental and anything that changed while we were offline was missed.
let hasConnectedBefore = false;

async function resync() {
  bus.emit('ws:status', { state: 'syncing' });
  await syncState();
  bus.emit('ws:status', {
    state: socket.connected ? 'connected' : 'disconnected',
  });
}

/** Manual escape hatch for the home-screen app — pull full state on demand. */
export async function refreshNow() {
  await resync();
}

function onConnect() {
  console.log("WS ready");
  socketId = socket.id;
  if (hasConnectedBefore) {
    console.log("WS reconnected — resyncing state");
    resync();
  } else {
    hasConnectedBefore = true;
    bus.emit('ws:status', { state: 'connected' });
  }
}

function onDisconnect(reason: string) {
  console.warn("WS disconnected:", reason);
  bus.emit('ws:status', { state: 'disconnected' });
}

function onDeviceDeclare(device: any) {
  const isNew = !store.get('devices').some((known) => known.id === device.id);
  DeviceActions.declare(device);
  // A genuinely-new device rises in; a device merely re-declaring on boot/ping
  // (already known) must not replay an entrance.
  if (isNew) entranceTile(device.id);
}

function onDeviceUpdate(device: any) {
  // Snapshot the pre-update on-state and reading, apply the patch, read back.
  const before = store.get('devices').find((known) => known.id === device.id);
  const prevOn = isDeviceOn(before);
  const prevReadout = coolerReadout(before);
  DeviceActions.update(device);
  const after = store.get('devices').find((known) => known.id === device.id);
  if (!after) return;
  // Per-device delta for the views: the store event above re-fires with the SAME
  // array (no way for a subscriber to tell one changed device from a full sync),
  // so the cheap leaf-patch path rides this bus event instead (devices.ts
  // onDeviceUpdate, overlay-modal's live device sheet).
  bus.emit('device:update', after);

  // A light/actuator flipped without us → announce it. Our own taps echo back
  // over WS; those stay silent (the CSS fill transition is feedback enough).
  const nextOn = isDeviceOn(after);
  if (prevOn !== undefined && prevOn !== nextOn && !wasSelfWrite(device.id)) {
    flareTile(device.id, nextOn === true);
  }
  // The cooler's hero reading ticked → reseat the digits (a live instrument).
  const nextReadout = coolerReadout(after);
  if (nextReadout !== null && prevReadout !== null && nextReadout !== prevReadout) {
    reseatReadout(device.id);
  }
}

function onSensorDeclare(sensor: any) {
  const isNew = !store.get('sensors').some((known) => known.id === sensor.id);
  SensorActions.declare(sensor);
  if (isNew) entranceChip(sensor.id);
}

function onSensorUpdate(sensor: any) {
  // Compare the formatted reading before/after so a periodic report with an
  // unchanged value doesn't flash. Format the RAW payload BEFORE merging it, so
  // the store always holds the formatted value (the old order formatted a
  // throwaway copy: the store kept the raw "t:h" string, the chip rendered
  // `undefined`, and the string-vs-object compare made this reseat fire on
  // every unchanged report).
  const before = store.get('sensors').find((known) => known.id === sensor.id);
  const prev = before ? JSON.stringify(before.value) : null;
  if (sensor.sensorType === undefined && before) sensor.sensorType = before.sensorType;
  SensorsService.formatSensorsValues([sensor]);
  SensorActions.update(sensor);
  const after = store.get('sensors').find((known) => known.id === sensor.id);
  if (!after) return;
  bus.emit('sensor:update', after);
  if (prev !== null && JSON.stringify(after.value) !== prev) {
    reseatChip(sensor.id);
  }
}

/** Every socket event the dashboard listens to, and what answers it. */
const SOCKET_HANDLERS: [string, (payload: any) => void][] = [
  ["connect", onConnect],
  ["disconnect", onDisconnect],
  ['device-declare', onDeviceDeclare],
  ['device-update', onDeviceUpdate],
  // LOCAL_AGENDA: the hub mirrors every agenda mutation/fire so an open calendar refreshes
  // (a reminder set by voice appears without a reload).
  ['agenda-update', (change: { reason?: string; id?: string }) => bus.emit('agenda:changed', change || {})],
  // The hub mirrors every list change, so a thing noted by voice appears in an open Listas screen.
  ['lists-update', (change: { list?: string }) => bus.emit('lists:changed', change || {})],
  // Who is home (the hub's home/driver.ts): Settings' chips and the owner's «Presencia» page follow it live.
  ['home-update', (home) => bus.emit('home:changed', home || null)],
  ['sensor-declare', onSensorDeclare],
  ['sensor-update', onSensorUpdate],
];

export function initWebSockets() {
  for (const [event, handler] of SOCKET_HANDLERS) socket.on(event, handler);

  // A kiosk/home-screen display sleeps and wakes; the socket can look alive but
  // have silently missed events while the tab was backgrounded. Re-pull on every
  // return to visibility so the screen is never stale when someone walks up to it.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      resync();
    }
  });
}

export function getSocketId() {
  return socket.id;
}
