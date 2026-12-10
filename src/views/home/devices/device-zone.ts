/** The room select of a device's sheet: assign a room, add one to the shared registry, remove one. */
import { updateOverlayData } from "../../../components/overlay-modal/overlay-modal";
import { store } from "../../../store/store";
import { submitDataChange } from "../../../utils/server-handler";
import {
  addZone as svcAddZone,
  removeZone as svcRemoveZone,
  zoneOptions,
} from "../../../utils/zones.service";

/** Persist the dropdown's selected zone. Re-orders zoneOptions so the chosen
 * value stays first (= selected) across the overlay re-render. */
export function saveZone(data: any) {
  const el = document.getElementById(data.id + "_zone") as HTMLSelectElement | null;
  const value = el?.value ?? "";
  data.zone = value;
  submitDataChange(data.id, "devices", "zone", value);
  updateOverlayData({ ...data, zoneOptions: zoneOptions(value, store.get("zones")) });
}

/** Add a new zone to the shared registry and assign it to this device. */
export async function addZone(data: any) {
  const input = document.getElementById(data.id + "_zoneNew") as HTMLInputElement | null;
  const name = input?.value?.trim();
  if (!name) return;
  const zones = await svcAddZone(name);
  if (input) input.value = "";
  data.zone = name;
  submitDataChange(data.id, "devices", "zone", name);
  updateOverlayData({ ...data, zoneOptions: zoneOptions(name, zones) });
}

/** Remove this device's current zone from the shared registry, unassigning it. */
export async function removeZone(data: any) {
  if (!data.zone) return;
  const zones = await svcRemoveZone(data.zone);
  data.zone = "";
  submitDataChange(data.id, "devices", "zone", "");
  updateOverlayData({ ...data, zoneOptions: zoneOptions("", zones) });
}
