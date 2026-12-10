/**
 * Camera tune overlay — saved-view (preset) management + imaging sliders.
 *
 * The TILE owns the everyday controls (D-pad nudge + preset recall chips); this
 * overlay owns the manage/tune surface: save the current aim as a named view,
 * delete a view, and set the sensor profile (brightness/saturation/contrast/
 * sharpness — and day/night IR when the camera exposes it). All writes go through
 * the hub `/camera/:id` proxy (auth + audit); nothing here talks to the camera.
 *
 * Vision-only cameras (the static RTSP fleet) open THIS overlay from the tile —
 * the hub device-edit overlay doesn't apply to them (no hub device row).
 */
import { openOverlay, updateOverlayData } from "../../../components/overlay-modal/overlay-modal";
import {
  CameraControls,
  cameraDeletePreset,
  cameraSavePreset,
  cameraSetImaging,
  cameraPtzGoto,
  fetchCameraControls,
} from "../../../utils/server-handler";
import { getGlobalPosition } from "../../../utils/utils.service";
import CameraCtlView from "../overlay-views/camera-ctl.template.html?raw";
import { oops } from "./camera-live/live.state";
import { Device, roomLabel } from "./devices.model";

/** The MC200 family stores at most 8 presets; surface the limit instead of the
 * camera's opaque fault when the user hits it. */
const PRESET_LIMIT = 8;

export type ControlsChanged = (camId: string, ctl: CameraControls) => void;

/** Rebuild the overlay's data blob (bindrjs: reassign, don't mutate — §7). */
function overlayData(device: Device, ctl: CameraControls) {
  return {
    id: device.id,
    name: device.name,
    zone: device.zone || ctl.zone || "",
    zoneLabel: roomLabel(device.zone || ctl.zone),
    ptz: !!ctl.onvif?.ptz,
    imaging: ctl.onvif?.imaging ? { ...(ctl.imaging || {}) } : null,
    irCut: ctl.imaging?.ir_cut ?? null,
    presets: ctl.presets || [],
    presetsFull: (ctl.presets || []).length >= PRESET_LIMIT,
    reachable: ctl.reachable,
    motionEvents: !!ctl.onvif?.events,
  };
}

/** Read the camera's controls again and repaint the overlay with them. */
async function refresh(device: Device, data: any, onChanged: ControlsChanged) {
  const fresh = await fetchCameraControls(device.id);
  if (!fresh) return;
  onChanged(device.id, fresh);
  updateOverlayData({ ...data, ...overlayData(device, fresh) });
}

async function savePreset(device: Device, data: any, onChanged: ControlsChanged) {
  const input = document.getElementById(`${device.id}_newPreset`) as HTMLInputElement | null;
  const name = (input?.value || "").trim();
  if (!name) return oops("Primero ponle nombre a la vista");
  if (data.presetsFull) return oops(`Esta cámara guarda hasta ${PRESET_LIMIT} vistas`);
  const saved = await cameraSavePreset(device.id, name);
  if (!saved) return oops("No se pudo guardar la vista");
  if (input) input.value = "";
  await refresh(device, data, onChanged);
}

/** The template's actions, by the names it calls them. */
function controlsActions(device: Device, ctl: CameraControls, onChanged: ControlsChanged) {
  return {
    gotoPreset: async (_data: any, token: string) => {
      if (!(await cameraPtzGoto(device.id, token))) oops("No se pudo mover la cámara");
    },
    savePreset: (data: any) => savePreset(device, data, onChanged),
    deletePreset: async (data: any, token: string) => {
      if (!(await cameraDeletePreset(device.id, token))) return oops("No se pudo eliminar la vista");
      await refresh(device, data, onChanged);
    },
    // Commit one imaging field on slider release; the response carries the merged
    // settings, so refresh keeps the other sliders honest.
    setImaging: async (data: any, field: string, event: Event) => {
      const value = parseInt((event.target as HTMLInputElement).value, 10);
      const result = await cameraSetImaging(device.id, { [field]: value });
      if (!result) return oops("No se pudo ajustar la imagen");
      updateOverlayData({ ...data, imaging: { ...(result.imaging || data.imaging) } });
      onChanged(device.id, { ...ctl, imaging: result.imaging || ctl.imaging });
    },
  };
}

export function openCameraControls(event: any, device: Device, ctl: CameraControls, onChanged: ControlsChanged) {
  openOverlay({
    template: CameraCtlView,
    data: overlayData(device, ctl),
    actions: controlsActions(device, ctl, onChanged),
    startRect: getGlobalPosition(event.target),
    padding: { x: 6, y: 50 },
  });
}
