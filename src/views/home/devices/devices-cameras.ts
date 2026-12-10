/**
 * The camera side of the devices view: who is in view, each camera's health and
 * controls, and the tiles of cameras that exist only in the vision roster.
 */
import { showToaster } from "../../../components/popup-message/popup-message";
import { plainData } from "../../../core/plain-data";
import { CameraControls, cameraSetPrivacy, fetchCameraControls } from "../../../utils/server/cameras";
import { VisionCameraStatus, ZoneOccupant } from "../../../utils/server/vision";
import { openCameraControls } from "./camera-ctl.service";
import { camDisplayName, summariseCamHealth, summariseOccupants } from "./camera-tile";
import { decorateDevice, hasCamView } from "./device-tile";
import { Device, DeviceGroup } from "./devices.model";
import type { DevicesTabClass } from "./devices";

/** A tile for a camera that never declares to the hub (static RTSP fleet). */
function visionTile(status: VisionCameraStatus): Device {
  return decorateDevice({
    id: status.id,
    deviceCategory: "camera",
    name: camDisplayName(status),
    zone: status.zone,
    manual: false,
    value: null,
    type: "boolean",
    operationalRanges: [],
    visionOnly: true,
  } as unknown as Device);
}

export class CameraTiles {
  private zoneOccupants: Record<string, ZoneOccupant[]> = {};
  private camStatus: Record<string, VisionCameraStatus> = {};
  // Latest per-camera worker statuses (vision poll) — kept so vision-only tiles can
  // be re-synthesized after a store sync replaces bind.devices.
  private lastCameras: VisionCameraStatus[] = [];
  // Per-camera control summary (capabilities/presets/imaging) via the hub proxy —
  // fetched once per camera when the poll first shows it is ONVIF-capable.
  private camControls: Record<string, CameraControls> = {};
  private camCtlRequested = new Set<string>();

  constructor(private tab: DevicesTabClass) {}

  /** Camera "who is here" headline — fed by the vision-service occupancy poller. */
  occupancyChanged(zones: Record<string, ZoneOccupant[]> | undefined) {
    this.zoneOccupants = zones || {};
    this.applyOccupancy();
  }

  /** Per-camera worker health (same poll) — drives the tile's stream/detection
   * badge, synthesizes tiles for vision-roster-only cameras (static RTSP fleet),
   * and lazily fetches each ONVIF camera's control summary (D-pad/presets/image). */
  camerasChanged(cameras: VisionCameraStatus[]) {
    this.camStatus = {};
    cameras.forEach((camera) => (this.camStatus[camera.id] = camera));
    this.syncVisionTiles(cameras);
    this.fetchCamControls(cameras);
    this.applyOccupancy();
  }

  /** What the cameras add to a room's sentence: who is there by name, or — in a
   * room that only has a camera — that nobody is in view. */
  whoIn(group: DeviceGroup): string | undefined {
    const occupants = this.zoneOccupants[group.key];
    if (occupants && occupants.length) return summariseOccupants(occupants);
    const watched = group.envMotion == null &&
      group.devices.some((device) => device.deviceCategory === "camera" && !device.privacy && this.camStatus[device.id]);
    return watched ? "Nadie a la vista" : undefined;
  }

  /** A store sync replaced the array — re-merge the vision-only camera tiles. */
  resync() {
    this.syncVisionTiles(this.lastCameras);
  }

  /** A vision-only tile follows its camera's zone; a hub device with the same id wins. */
  private rezone(existing: Device, status: VisionCameraStatus): boolean {
    if (!existing.visionOnly || existing.zone === status.zone) return false;
    existing.zone = status.zone;
    existing.name = camDisplayName(status);
    return true;
  }

  /** Reconcile tiles for cameras that live only in the vision roster (static RTSP
   * fleet — they never declare to the hub): push a synthetic camera Device into the
   * BOUND devices array (the same path a hub `device:declare` takes — items must
   * enter bindrjs through a bound array or their template region never evaluates),
   * drop tiles whose camera vanished, keep zones fresh. Rebuilds the groups only on
   * a structural change (the poll runs every 15s). */
  private syncVisionTiles(cameras: VisionCameraStatus[]) {
    this.lastCameras = cameras;
    if (!this.tab.mounted) return;
    const current: Device[] = this.tab.bind.devices || [];
    const wanted = new Set(cameras.map((camera) => camera.id));
    // Keep everything except synthetic tiles whose camera left the vision roster.
    const next = current.filter((device) => !device.visionOnly || wanted.has(device.id));
    let changed = next.length !== current.length;
    for (const status of cameras) {
      const existing = next.find((device) => device.id === status.id);
      if (existing) changed = this.rezone(existing, status) || changed;
      else {
        next.push(visionTile(status));
        changed = true;
      }
    }
    if (!changed) return;
    // Whole-array reassignment (never push into the bound array) — the only
    // add-an-item path bindrjs re-renders reliably (DESIGN.md §7).
    this.tab.bind.devices = next;
    this.tab.assignGroups();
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

  /** Every tile with a live view — `camera` nodes (hub-declared + vision-only) plus
   * camera-equipped satellites — so occupancy/health enrichment reaches them all.
   * Satellites carry no ONVIF caps, so the PTZ/imaging fields stay false for them. */
  private cameraTiles(): Device[] {
    return this.tab.renderedDevices().filter(hasCamView);
  }

  find(deviceId: string): Device | undefined {
    return this.cameraTiles().find((device) => device.id === deviceId);
  }

  /** Open the camera tune overlay (saved views + image). Fetches the control summary
   * on demand if the lazy poll hasn't landed yet. */
  async openTune(device: Device) {
    let ctl = this.camControls[device.id];
    if (!ctl) {
      ctl = (await fetchCameraControls(device.id)) || undefined as any;
      if (ctl) this.camControls[device.id] = ctl;
    }
    if (!ctl || !ctl.onvif) {
      showToaster({ message: "Esta cámara no tiene controles remotos", from: "bottom", timer: 2000 });
      return;
    }
    openCameraControls({ target: this.tab.tileEl(device.id) }, device, ctl, (camId, fresh) => {
      this.camControls[camId] = fresh;
      this.applyOccupancy();
    });
  }

  /** One camera tile's occupancy, worker health and ONVIF control state. Every write
   * is guarded on change — bindrjs runs the full pipeline on identical writes. */
  private applyTo(device: Device) {
    const put = <Key extends keyof Device>(key: Key, val: Device[Key]) => {
      if (device[key] !== val) device[key] = val;
    };
    const status = this.camStatus[device.id];
    put("who", summariseOccupants(this.zoneOccupants[device.zone || "_"]));
    const health = summariseCamHealth(status);
    put("camHealth", health.text);
    // Single token — bindrjs :class add/removes ONE class (multi-word throws in
    // DOMTokenList.add and aborts the whole rebind pass, blanking the tile).
    put("camHealthClass", `cam-health--${health.state}`);
    put("camHealthTitle", health.title);
    // Which controls the tile draws (fixed cams: no D-pad; ESP32-CAMs: nothing).
    // Order matters: presets BEFORE the ptz flag — flipping `ptz` re-renders the
    // control bar immediately and its :foreach must already have a real array.
    const caps = this.camControls[device.id]?.onvif ?? status?.onvif ?? null;
    const presets = this.camControls[device.id]?.presets || device.presets || [];
    if (JSON.stringify(device.presets) !== JSON.stringify(presets)) device.presets = plainData(presets);
    if (JSON.stringify(device.onvifCaps) !== JSON.stringify(caps)) device.onvifCaps = plainData(caps);
    put("ptz", !!caps?.ptz);
    put("imagingCaps", !!caps?.imaging);
    // Only the IP-cam fleet archives footage → only they get a Recordings entry point.
    put("records", !!status?.records);
    // Privacy mode: gates the tile's stream <img> off and lights the toggle.
    put("privacy", !!status?.privacy);
    put("privacyClass", device.privacy ? "cam-priv--on" : "cam-priv--off");
  }

  /** Push the latest per-zone occupancy + worker health + ONVIF control state onto
   * each camera tile (hub-declared and vision-only alike). */
  applyOccupancy() {
    if (!this.tab.mounted) return;
    this.cameraTiles().forEach((device) => this.applyTo(device));
    this.tab.refreshSentences();
  }

  /** Flip a camera's privacy mode (stop/resume streaming + recording + perception).
   * Optimistic — the tile flips instantly; reverts with a toast if the hub/vision
   * call fails. The worker-status poll keeps it honest afterwards. */
  togglePrivacy(device: Device) {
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
}
