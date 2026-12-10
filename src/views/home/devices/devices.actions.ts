/** What the devices view's rows, tiles and camera controls do when touched: the template's handlers. */
import { showToaster } from "../../../components/popup-message/popup-message";
import { store } from "../../../store/store";
import { cameraPtzGoto, cameraPtzMove } from "../../../utils/server-handler";
import { SensorsTab } from "../sensors/sensors";
import { CAM_NUDGE_MS, CAM_NUDGE_SPEED, openCameraLive } from "./camera-live/camera-live";
import { Channel } from "./channels";
import { Device } from "./devices.model";
import type { DevicesTabClass } from "./devices";
import { openPrinterSheet } from "./printer-sheet";

/** From this width the room list and the open room sit side by side. */
export const WIDE_AT = 900;

const isLight = (device: Device) => device.deviceCategory === "light" || device.deviceCategory === "dimmable-light";
const primaryActuator = (device: Device) => (device.channels || []).find((channel) => channel.role === "actuator");
const oops = (message: string) => showToaster({ message, from: "bottom", timer: 2000 });

/** On or off for a device's one actuator. A dimmable light comes back at the level
 * it had (or full the first time). */
function setPower(tab: DevicesTabClass, device: Device, primary: Channel, turnOn: boolean) {
  if (primary.kind === "boolean") return tab.writeChannel(device, primary, turnOn);
  if (!turnOn) (device as any)._last = primary.value;
  tab.writeChannel(device, primary, turnOn ? (device as any)._last || primary.max : 0);
}

function openPrinter(tab: DevicesTabClass, target: HTMLElement, device: Device) {
  openPrinterSheet({ target }, device, tab.devicesService.sheetSettings(device));
}

// ── rooms and roomless things ───────────────────────────────────────────────

/** A row tap opens the room (structural: the open group's tiles render, the
 * previous one's are removed — which also stops its camera stream). */
function openRoom(tab: DevicesTabClass, key: string) {
  if (tab.openKey === key && window.innerWidth >= WIDE_AT) return;
  tab.openKey = key;
  tab.setGroups();
  document.getElementById("main-content")?.scrollTo?.({ top: 0 });
}

/** setGroups would re-open the first room on a wide screen; a phone gets the list. */
function closeRoom(tab: DevicesTabClass) {
  tab.openKey = "";
  tab.setGroups();
}

/** The row's switch = the room's lights. Any light on → all off; all off →
 * all on (a dimmable returns to the level it had, or full the first time). */
function toggleRoomLights(tab: DevicesTabClass, event: Event, key: string) {
  event.stopPropagation();
  if (!(tab.bind.groups || []).some((group) => group.key === key)) return;
  const lights = (tab.bind.devices || []).filter((device) => (device.zone || "") === key && isLight(device));
  const turnOn = !lights.some((device) => device.isOn);
  for (const device of lights) {
    const primary = primaryActuator(device);
    if (primary && !!device.isOn !== turnOn) setPower(tab, device, primary, turnOn);
  }
  tab.refreshSummaries();
}

/** Header action: every light in the room, off — one tap on the way out. */
function lightsOff(tab: DevicesTabClass, event: Event, key: string) {
  event.stopPropagation();
  const group = (tab.bind.groups || []).find((candidate) => candidate.key === key);
  if (!group) return;
  for (const device of group.devices.filter(isLight)) {
    const primary = primaryActuator(device);
    if (primary && device.isOn) tab.writeChannel(device, primary, primary.kind === "boolean" ? false : 0);
  }
  tab.assignGroups();
}

/** A roomless thing's row opens its own sheet. */
function openThing(tab: DevicesTabClass, id: string) {
  const device = (tab.bind.devices || []).find((candidate) => candidate.id === id);
  if (!device) return;
  const target = document.getElementById(`thing-${id}`) || document.body;
  if (device.deviceCategory === "printer") openPrinter(tab, target, device);
  else tab.devicesService.editClick({ target }, device);
}

/** A roomless thing with one on/off actuator (a light with no room) gets the
 * same switch a tile would. */
function toggleThingPower(tab: DevicesTabClass, event: Event, id: string) {
  const device = (tab.bind.devices || []).find((candidate) => candidate.id === id);
  if (device) toggleTilePower(tab, event, device);
  else event.stopPropagation();
}

/** Rows are buttons: Enter / Space do what a tap does. */
function rowKey(tab: DevicesTabClass, event: KeyboardEvent, key: string, thing: boolean) {
  if (event.key !== "Enter" && event.key !== " ") return;
  if ((event.target as HTMLElement).closest(".switch")) return; // the switch handles its own keys
  event.preventDefault();
  if (thing) openThing(tab, key);
  else openRoom(tab, key);
}

export function roomActions(tab: DevicesTabClass) {
  return {
    openRoom: (key: string) => openRoom(tab, key),
    closeRoom: () => closeRoom(tab),
    onRoomPower: (event: Event, key: string) => toggleRoomLights(tab, event, key),
    onRowKey: (event: KeyboardEvent, key: string, thing: boolean) => rowKey(tab, event, key, thing),
    onThingPower: (event: Event, id: string) => toggleThingPower(tab, event, id),
    onThingClick: (id: string) => openThing(tab, id),
    onLightsOff: (event: Event, key: string) => lightsOff(tab, event, key),
  };
}

// ── tiles ───────────────────────────────────────────────────────────────────

/** ONE rule for every tile: tapping the tile OPENS it (a camera opens its
 * live view, everything else its sheet). Whatever acts immediately is a
 * visible control ON the tile — the power switch, the cooler's chips, the
 * mic chip, a slider — never the tile body. */
function openTile(tab: DevicesTabClass, device: Device) {
  const target = tab.tileEl(device.id);
  if (device.deviceCategory === "camera") openCameraLive({ target }, device);
  else if (device.deviceCategory === "printer") openPrinter(tab, target, device);
  else tab.devicesService.editClick({ target }, device);
}

/** The tile's power switch: on/off for the device's one actuator. */
function toggleTilePower(tab: DevicesTabClass, event: Event, device: Device) {
  event.stopPropagation();
  const primary = primaryActuator(device);
  if (!primary) return;
  const isOn = primary.kind === "boolean" ? !!primary.value : (primary.value as number) > 0;
  setPower(tab, device, primary, !isOn);
}

function setChannel(tab: DevicesTabClass, event: Event, deviceId: string, channelKey: string, value: boolean | number) {
  event.stopPropagation();
  const found = tab.find(deviceId, channelKey);
  if (found) tab.writeChannel(found.device, found.channel, value);
}

/** Number setting stepper (cooler target). */
function stepChannel(tab: DevicesTabClass, event: Event, deviceId: string, channelKey: string, dir: -1 | 1) {
  event.stopPropagation();
  const found = tab.find(deviceId, channelKey);
  if (!found) return;
  const { channel } = found;
  const next = Math.min(channel.max, Math.max(channel.min, (channel.value as number) + dir * channel.step));
  if (next !== channel.value) tab.writeChannel(found.device, channel, next);
}

/** The tile's ⋯. One sheet for the printer: the ⋯ opens the same one as the tile. */
function editTile(tab: DevicesTabClass, event: any, device: Device) {
  event.stopPropagation();
  if (device.deviceCategory === "printer") openPrinter(tab, tab.tileEl(device.id), device);
  else tab.devicesService.editClick(event, device);
}

/** Sensor chip (room-card sensor row) → the sensor detail overlay. Delegates to the
 * headless sensors component, which owns the overlay's calibration / radar-debug actions. */
function openSensor(event: Event, sensorId: string) {
  event.stopPropagation();
  const sensor = (store.get("sensors") || []).find((candidate) => candidate.id === sensorId);
  if (sensor) SensorsTab.sensorTouchEnd(event, sensor);
}

export function tileActions(tab: DevicesTabClass) {
  return {
    onTileClick: (device: Device) => openTile(tab, device),
    onTilePower: (event: Event, device: Device) => toggleTilePower(tab, event, device),
    // Boolean chips (cooler fan/water).
    onChannelSet: (event: Event, deviceId: string, channelKey: string, value: boolean | number) =>
      setChannel(tab, event, deviceId, channelKey, value),
    // Number actuator slider (dimmable brightness) — commit on change.
    onChannelSlider: (event: Event, deviceId: string, channelKey: string) =>
      setChannel(tab, event, deviceId, channelKey, parseInt((event.target as HTMLInputElement).value)),
    onChannelStep: (event: Event, deviceId: string, channelKey: string, dir: -1 | 1) =>
      stepChannel(tab, event, deviceId, channelKey, dir),
    stop: (event: Event) => event.stopPropagation(),
    onEditClick: (event: any, device: Device) => editTile(tab, event, device),
    onSensorClick: openSensor,
  };
}

// ── camera tile controls (CAMERA_ONVIF_CONTROL_PLAN §2/§4) ──────────────────

/** One tap = one short auto-stopped nudge; the arrows can never leave the
 * camera moving. Fire-and-forget with a toast on failure — the live view
 * itself is the feedback. */
function nudge(event: Event, deviceId: string, dx: number, dy: number) {
  event.stopPropagation();
  cameraPtzMove(deviceId, dx * CAM_NUDGE_SPEED, dy * CAM_NUDGE_SPEED, CAM_NUDGE_MS).then((ok) => {
    if (!ok) oops("No se pudo mover la cámara");
  });
}

function gotoPreset(event: Event, deviceId: string, token: string) {
  event.stopPropagation();
  cameraPtzGoto(deviceId, token).then((ok) => {
    if (!ok) oops("No se pudo ir a esa vista");
  });
}

/** Camera ⋯ — the config path (tap on the tile itself = live lightbox).
 * Vision-roster cams have no hub device row, so the hub edit overlay
 * doesn't apply; they get the camera tune overlay (views + image). */
function editCamera(tab: DevicesTabClass, event: any, device: Device) {
  event.stopPropagation();
  if (device.visionOnly) tab.cameras.openTune(device);
  else tab.devicesService.editClick({ target: tab.tileEl(device.id) }, device);
}

export function cameraActions(tab: DevicesTabClass) {
  return {
    // Camera banner tap = the fullscreen live lightbox. Cameras also get here
    // via the whole-tile tap (propagation is stopped so it opens once); for a
    // camera-equipped satellite the banner is the ONLY expand path — its tile
    // body is the audio controls, so the tile tap can't mean "watch".
    onCamExpand: (event: Event, device: Device) => {
      event.stopPropagation();
      openCameraLive({ target: tab.tileEl(device.id) }, device);
    },
    onCamEdit: (event: any, device: Device) => editCamera(tab, event, device),
    onCamNudge: nudge,
    onCamGoto: gotoPreset,
    onCamSettings: (event: any, deviceId: string) => {
      event.stopPropagation();
      const device = tab.cameras.find(deviceId);
      if (device) tab.cameras.openTune(device);
    },
    // Privacy switch — the "stop watching this camera" control (label-row shield).
    onCamPrivacy: (event: Event, device: Device) => {
      event.stopPropagation();
      tab.cameras.togglePrivacy(device);
    },
  };
}
