import { openOverlay, updateOverlayData } from "../../../components/overlay-modal/overlay-modal";
import { showToaster } from "../../../components/popup-message/popup-message";
import { store } from "../../../store/store";
import { BlindsConfigureActions, setServerChannel, submitDataChange, toggleServerDevice } from "../../../utils/server/nodes";
import { authedFetch, server } from "../../../utils/server/base";
import { getGlobalPosition } from "../../../utils/utils.service";
import { zoneOptions } from "../../../utils/zones.service";
import DeviceEditView from "../overlay-views/devices-edit.template.html?raw";
import { channelSchema } from "./channel-schema";
import { addZone, removeZone, saveZone } from "./device-zone";
import { Device } from "./devices.model";
import { clearListenQuiet, loadListen, setListen, setListenQuiet } from "./listen-room";
import { parseOperationalRanges, removeOperationalRange, saveOperationalRanges } from "./operational-ranges";
import {
  buildNoiseRows,
  noiseTimerOptions,
  setNoiseLayerLevel,
  setNoiseLevel,
  setNoiseTimer,
  toggleNoiseLayer,
} from "./sleep-sounds";

const DeviceInputType: { [key in Device["deviceCategory"]]?: string } = {
  "evap-cooler": "button",
  "dimmable-light": "range",
  blinds: "range",
};


/** The "saved" toast per edited field (the field key itself is never shown). */
const SAVED_MESSAGES: Record<string, string> = {
  name: "Nombre guardado",
  manual: "Modo guardado",
};

/** Stepper origin when a cooler somehow has no numeric target yet (matches the
 * server's Node.initialValue default). Not a display fallback — the template shows
 * the real value; this only seeds the first ± press. */
const DEFAULT_TARGET = 26;

/** What the device sheet's template reads beside the device itself. */
function sheetData(device: Device) {
  return {
    ...device,
    icon: device.icon || "iconoir-electronics-chip",
    inputType: DeviceInputType[device.deviceCategory],
    parsedRanges: parseOperationalRanges(device.operationalRanges),
    // Options for the zone <select>, current value ordered first (see
    // zoneOptions). Picks from the shared registry instead of free-typing.
    zoneOptions: zoneOptions(device.zone, store.get("zones")),
    // Sleep sounds (SATELLITE_SLEEP_SOUNDS 6.4): decorated layer rows +
    // current-value-first timer options, kept beside value (M4).
    noiseRows: buildNoiseRows(device),
    noiseTimerOptions: noiseTimerOptions(Number((device.value ?? {}).noiseTimerMin) || 0),
  };
}

export class DevicesServiceClass {
  constructor() {}

  /** The name / room block every device sheet shares: its data and its actions.
   *  The printer's own sheet carries it too, so a printer has a single sheet. */
  sheetSettings(device: Device) {
    return {
      data: { zoneOptions: zoneOptions(device.zone, store.get("zones")) },
      actions: { saveProp: this.saveProp.bind(this), saveZone, addZone, removeZone },
    };
  }

  /** Every handler the device sheet's template calls, by the name it calls it. */
  private sheetActions() {
    return {
      saveProp: this.saveProp.bind(this),
      updateDevice: this.updateDevice.bind(this),
      configureBlinds: this.configureBlinds.bind(this),
      updateEvapCoolerTarget: this.updateEvapCoolerTarget.bind(this),
      setCoolerChannel: this.setCoolerChannel.bind(this),
      setSatChannel: this.setSatChannel.bind(this),
      setNoiseLevel,
      toggleNoiseLayer,
      setNoiseLayerLevel,
      setNoiseTimer,
      setListen,
      setListenQuiet,
      clearListenQuiet,
      saveOperationalRanges,
      removeOperationalRange,
      saveZone,
      addZone,
      removeZone,
    };
  }

  editClick(event: any, device: Device) {
    const data = sheetData(device);
    const startRect = getGlobalPosition(event.target);
    loadListen(device);
    openOverlay({
      template: DeviceEditView,
      data,
      actions: this.sheetActions(),
      startRect,
      padding: { x: 6, y: 50 },
    });
  }

  updateDevice(device: Device) {
    toggleServerDevice(device)
      .then(({ success }) => {
        if (!success) {
          return showToaster({
            message: "Algo salió mal",
            from: "bottom",
            timer: 2000,
          });
        }
      })
      .catch(() => {
        showToaster({
          message: "No se pudo conectar con el dispositivo",
          from: "bottom",
          timer: 2000,
        });
        // Revert value if failed
        device.value = !device.value;
      });
  }

  /** Step the cooler target ±1 °C, clamped to the schema range, via a
   * channel-addressed write. Routing through the channel path (vs the old
   * whole-value POST) means the hub folds just `target` into the blob and can never
   * drop a sibling channel — and a `setting` channel doesn't latch `manual`, so the
   * closed loop keeps tracking the new setpoint. */
  updateEvapCoolerTarget(device: any, operator: -1 | 1) {
    const range = channelSchema("evap-cooler")?.find((channel) => channel.key === "target")?.range;
    const min = range?.min ?? 16;
    const max = range?.max ?? 30;
    const step = range?.step ?? 1;
    const current = typeof device.value?.target === "number" ? device.value.target : DEFAULT_TARGET;
    const next = Math.min(max, Math.max(min, current + step * operator));
    if (next === current) return Promise.resolve({ success: true });
    return this.writeOverlayChannel(device, "target", next);
  }

  /** Toggle a cooler actuator channel (fan / water) via a channel-addressed write,
   * replacing the old "mutate device.value then POST the whole blob" path that
   * could ship a stale/partial value and wipe `target`. */
  setCoolerChannel(device: any, channel: string, value: boolean) {
    return this.writeOverlayChannel(device, channel, value);
  }

  /** Satellite Controls (detail sheet): volume / mic / flip / eco. The volume
   * slider hands us its string value — coerce; everything else is boolean. All
   * are `setting`-role channels, so writes never latch the manual lock. */
  setSatChannel(device: any, channel: string, value: boolean | string) {
    const next = typeof value === "string" ? Number(value) : value;
    return this.writeOverlayChannel(device, channel, next);
  }

  /** Channel-addressed write from the detail overlay. Optimistically folds the one
   * channel into the overlay's value (so the UI reacts immediately), posts
   * {id, channel, value} to /device-update, and reverts on failure. The authoritative
   * value (and the tile/store) re-syncs from the server's device-update broadcast. */
  private writeOverlayChannel(device: any, channel: string, value: boolean | number) {
    const previous = device.value;
    updateOverlayData({ ...device, value: { ...(device.value ?? {}), [channel]: value } });
    return setServerChannel(device.id, channel, value)
      .then((res) => {
        if (!res.success) {
          updateOverlayData({ ...device, value: previous });
          showToaster({ message: "Algo salió mal", from: "bottom", timer: 2000 });
        }
        return res;
      })
      .catch(() => {
        updateOverlayData({ ...device, value: previous });
        showToaster({ message: "No se pudo conectar con el dispositivo", from: "bottom", timer: 2000 });
        return { success: false };
      });
  }

  /** Debounce timers per `${id}:${prop}` — the rename field calls saveProp on
   * EVERY keystroke (`:oninput`), so one POST + one toast per
   * character is avoided. The reactive echo lands immediately; the network
   * commit + confirmation settle once typing pauses. */
  private savePropTimers = new Map<string, ReturnType<typeof setTimeout>>();

  saveProp(data: any, prop: string, value?: any) {
    if (value == null) {
      let element: HTMLInputElement | null = document.getElementById(
        data.id + `_${prop}`,
      ) as HTMLInputElement;
      value = element?.value;
      if (prop === "manual") {
        value = !element.checked;
      }
    }
    if (value !== undefined) {
      data[prop] = value;
      const key = `${data.id}:${prop}`;
      const pending = this.savePropTimers.get(key);
      if (pending) clearTimeout(pending);
      this.savePropTimers.set(
        key,
        setTimeout(() => {
          this.savePropTimers.delete(key);
          submitDataChange(data.id, "devices", prop, value).then(() => {
            showToaster({
              from: "bottom",
              message: SAVED_MESSAGES[prop] ?? "Cambio guardado",
              timer: 2000,
            });
          });
        }, 450),
      );
    }
  }

  configureBlinds(device: any, action: BlindsConfigureActions) {
    return new Promise((resolve, reject) => {
      return authedFetch(server + "device-blinds-configure", {
        method: "POST",
        body: JSON.stringify({
          id: device.id,
          action,
        }),
      })
        .then((res) => res.json())
        .then((result) => {
          if (result) {
            resolve({
              data: result,
              success: true,
            });
          } else {
            reject();
          }
        });
    });
  }
}
export const DevicesService = new DevicesServiceClass();
