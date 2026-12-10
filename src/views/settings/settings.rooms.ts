/** The Rooms card: the shared zone registry, whose order is the Home board's room order. */
import { showToaster } from "../../components/popup-message/popup-message";
import { store } from "../../store/store";
import { setZones } from "../../utils/server-handler";
import { addZone, removeZone } from "../../utils/zones.service";
import type { RoomRow, RoomsState, SettingsState } from "./settings.model";

const oops = (message: string) => showToaster({ from: "bottom", message, timer: 2500 });

/** Build the Rooms card rows from the registry + what's assigned to each zone.
 * Registry order is the Home board's room order, so the arrows here reorder Home. */
export function buildRooms(): RoomRow[] {
  const zones: string[] = store.get("zones") || [];
  const devices = store.get("devices") || [];
  const sensors = store.get("sensors") || [];
  return zones.map((name, index) => {
    const deviceCount = devices.filter((node: any) => (node.zone || "").trim() === name).length;
    const sensorCount = sensors.filter((node: any) => (node.zone || "").trim() === name).length;
    const parts: string[] = [];
    if (deviceCount) parts.push(`${deviceCount} dispositivo${deviceCount === 1 ? "" : "s"}`);
    if (sensorCount) parts.push(`${sensorCount} sensor${sensorCount === 1 ? "" : "es"}`);
    return { name, label: name.charAt(0).toUpperCase() + name.slice(1), summary: parts.join(" · ") || "vacío", first: index === 0, last: index === zones.length - 1 };
  });
}

async function addRoom(state: SettingsState) {
  const name = (state.newRoomName || "").trim();
  if (!name) return;
  try {
    await addZone(name);
    state.newRoomName = "";
    const input = document.getElementById("set-room-new") as HTMLInputElement | null;
    if (input) input.value = "";
  } catch {
    oops("No se pudo agregar el cuarto");
  }
}

/** Removes the room from the registry. Devices/sensors keep their stored zone
 * string (they show under that name until re-assigned) — nothing is deleted. */
async function removeRoom(name: string) {
  try {
    await removeZone(name);
  } catch {
    oops("No se pudo quitar el cuarto");
  }
}

async function moveRoom(name: string, dir: number) {
  const zones: string[] = [...(store.get("zones") || [])];
  const index = zones.indexOf(name);
  const inner = index + dir;
  if (index === -1 || inner < 0 || inner >= zones.length) return;
  [zones[index], zones[inner]] = [zones[inner], zones[index]];
  try {
    const next = await setZones(zones);
    store.set("zones", next);
  } catch {
    oops("No se pudo cambiar el orden de los cuartos");
  }
}

/** The card's part of the bind. `view.bind` is read when a handler runs, once the bind exists. */
export function roomsBind(view: { bind: SettingsState }): RoomsState {
  return {
    rooms: buildRooms(),
    newRoomName: "",
    addRoom: () => addRoom(view.bind),
    roomAsk: "",
    askRemoveRoom: (name: string) => { view.bind.roomAsk = name; },
    removeRoom: (name: string) => { view.bind.roomAsk = ""; removeRoom(name); },
    moveRoom: (name: string, dir: number) => moveRoom(name, dir),
  };
}
