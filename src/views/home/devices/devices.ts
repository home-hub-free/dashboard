import { Component } from "../../../core/component";
import { bus } from "../../../core/bus";
import { plainData } from "../../../core/plain-data";
import { store } from "../../../store/store";
import { showToaster } from "../../../components/popup-message/popup-message";
import { setServerChannel } from "../../../utils/server-handler";
import { markSelfWrite } from "../../../utils/live-motion";
import { startVisionOccupancy, stopVisionOccupancy } from "../../../utils/vision-handler";
import { Sensor } from "../sensors/sensors.model";
import { Channel, withChannelValue } from "./channels";
import { decorateDevice } from "./device-tile";
import { cameraActions, roomActions, tileActions, WIDE_AT } from "./devices.actions";
import { CameraTiles } from "./devices-cameras";
import template from "./devices.html?raw";
import { Device, DeviceGroup, DevicesTabState } from "./devices.model";
import { DevicesService, DevicesServiceClass } from "./devices.service";
import { patchDevice, refreshRoom, refreshSummary } from "./devices-leaf";
import { buildGroups, roomlessThings, roomSentence } from "./rooms";
import { decorateSensor } from "./sensor-chip";

export class DevicesTabClass extends Component<DevicesTabState> {
  devicesService: DevicesServiceClass;
  cameras = new CameraTiles(this);
  /** The open room ("" = just the list). Not persisted: the app opens on the house. */
  openKey = "";
  private unsubscribes: Array<() => void> = [];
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

  /** The room's sentence with what the cameras add. */
  private sentenceFor(group: DeviceGroup): string {
    return roomSentence(group, this.cameras.whoIn(group));
  }

  /** Leaf refresh of every row's sentence (lights flip, sensors tick, people move). */
  refreshSentences() {
    if (!this.mounted) return;
    (this.bind.groups || []).forEach((group) => {
      const sentence = this.sentenceFor(group);
      if (group.sentence !== sentence) group.sentence = sentence;
    });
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
  setGroups() {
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

  assignGroups() {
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
        ...roomActions(this),
        ...tileActions(this),
        ...cameraActions(this),
      },
    });
    // One path builds the list (open room on a wide screen, roomless things, sentences):
    // run it once for the first paint too.
    this.assignGroups();
    this.subscribe();
    startVisionOccupancy();
  }

  private subscribe() {
    this.unsubscribes = [
      store.subscribe("devices", (devices) => this.devicesChanged(devices)),
      store.subscribe("sensors", (sensors) => this.sensorsChanged(sensors)),
      // First full resync settled (either way) → leave the skeleton state. On
      // failure the empty state + offline banner tell the real story.
      bus.on("sync:done", () => {
        this.bind.loading = false;
      }),
      bus.on("device:update", (updatedDevice) => this.onDeviceUpdate(updatedDevice)),
      bus.on("vision:occupancy", (zones) => this.cameras.occupancyChanged(zones)),
      bus.on("vision:cameras", (cameras) => this.cameras.camerasChanged(cameras || [])),
    ];
  }

  /** Same array reference = a per-device update tick — that delta already
   * arrived as the bus `device:update` leaf-patch; only a structural
   * replacement (full sync, declare) pays for the whole-tree rebuild. */
  private devicesChanged(devices: Device[]) {
    if (devices === this.lastDevicesRef) return;
    this.lastDevicesRef = devices;
    this.rebuildFromStore(devices);
  }

  /** Room headers carry the zone's ambient glance — leaf-refresh them on
   * per-report sensor ticks; rebuild the groups only when the roster itself
   * changed (declare / full sync = new array). */
  private sensorsChanged(sensors: Sensor[]) {
    if (sensors === this.lastSensorsRef) return this.refreshZoneEnv();
    this.lastSensorsRef = sensors;
    this.assignGroups();
  }

  unmount() {
    this.unsubscribes.forEach((unsubscribe) => unsubscribe());
    this.unsubscribes = [];
    stopVisionOccupancy();
    super.unmount();
  }

  /** Full rebuild from a structurally-new store array: decorate fresh clones,
   * re-merge vision-only tiles, rebuild the groups. */
  private rebuildFromStore(devices: Device[]) {
    if (!this.mounted) return;
    this.bind.devices = devices.map((device) => decorateDevice(plainData(device)));
    this.cameras.resync();
    this.bind.hasDevices = this.bind.devices.length > 0;
    if (this.bind.hasDevices) this.bind.loading = false;
    this.assignGroups();
    this.cameras.applyOccupancy();
  }

  /** Leaf-refresh every zone header's ambient glance (reading + motion lamp) and
   * the room-card sensor chips from the store, without rebuilding the groups.
   * Write-if-changed so an unchanged periodic report costs near nothing. */
  private refreshZoneEnv() {
    if (!this.mounted) return;
    const sensors = store.get("sensors") || [];
    (this.bind.groups || []).forEach((group) => refreshRoom(group, sensors));
    this.refreshSentences();
  }

  /** Recompute each group's header summary in place (leaf mutation → just the header
   * text repaints) so "2 on" tracks live toggles without rebuilding/re-rendering every
   * tile. group.devices share refs with bind.devices, so isOn is already fresh. */
  refreshSummaries() {
    if (!this.mounted) return;
    (this.bind.groups || []).forEach(refreshSummary);
    this.refreshSentences();
  }

  /** The RENDERED reference for each device — the entry inside `bind.groups`,
   * which is the proxy layer the tile templates actually read through. Leaf
   * writes MUST go through this layer: writes through the flat `bind.devices`
   * layer update the shared data but empirically do not re-render the grouped
   * tiles (they only reliably subscribe to the groups-layer paths — the old code
   * never noticed because every tick rebuilt the whole groups tree). Falls back
   * to the flat entry for devices currently filtered out of the groups (data
   * stays fresh; the next rebuild renders it). */
  renderedDevices(): Device[] {
    const seen = new Map<string, Device>();
    const keep = (device: Device) => seen.has(device.id) || seen.set(device.id, device);
    (this.bind.groups || []).forEach((group) => (group.devices || []).forEach(keep));
    (this.bind.devices || []).forEach(keep);
    return [...seen.values()];
  }

  /** Resolve a (deviceId, channelKey) pair to the live RENDERED device + channel
   * (writes through the groups layer so the tile repaints — see renderedDevices). */
  find(deviceId: string, channelKey: string): { device: Device; channel: Channel } | null {
    const device = this.renderedDevices().find((candidate) => candidate.id === deviceId);
    const channel = device?.channels?.find((candidate) => candidate.key === channelKey);
    return device && channel ? { device, channel } : null;
  }

  /** The single channel-addressed write path: optimistically fold the value into
   * the blob + re-decorate, post {id, channel, value}, and revert on failure. */
  writeChannel(device: Device, channel: Channel, value: boolean | number) {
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

  /** The element a tile's overlay opens from, found by the tile's own id (tiles live inside
   * room sections, so DOM order is not the flat `devices` order). */
  tileEl(deviceId: string): HTMLElement {
    return (document.getElementById(`tile-${deviceId}`) as HTMLElement)
      || (document.getElementById("devices") as HTMLElement);
  }

  /** Per-device leaf patch (bus `device:update` — emitted by ws-handler after the
   * store merge). `updatedDevice` is the STORE's object: copy values off it as
   * plain clones, never the objects themselves (audit D1). A device the bind
   * doesn't know yet (declare race) falls back to the full rebuild. */
  private onDeviceUpdate(updatedDevice: Device) {
    if (!this.mounted) return;
    const device = this.renderedDevices().find((candidate) => candidate.id === updatedDevice.id);
    if (!device) return this.rebuildFromStore(store.get("devices") || []);
    const zoneChanged = updatedDevice.zone != null && updatedDevice.zone !== device.zone;
    patchDevice(device, updatedDevice);
    // A zone/name change reshuffles which section the tile belongs to → rebuild;
    // otherwise the in-place leaf patch above already repainted the tile, so just
    // refresh the header counts.
    if (zoneChanged) this.assignGroups();
    else this.refreshSummaries();
    if (device.deviceCategory === "camera") this.cameras.applyOccupancy();
  }
}

export const DevicesTab = new DevicesTabClass(DevicesService);
