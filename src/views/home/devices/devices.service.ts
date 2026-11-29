import {
  getOverlayData,
  openOverlay,
  updateOverlayData,
} from "../../../components/overlay-modal/overlay-modal";
import { showToaster } from "../../../components/popup-message/popup-message";
import { store } from "../../../store/store";
import {
  BlindsConfigureActions,
  authedFetch,
  getListenRoom,
  ListenRoom,
  server,
  setListenRoom,
  setSatelliteNoiseMix,
  setServerChannel,
  submitDataChange,
  toggleServerDevice,
} from "../../../utils/server-handler";
import { channelSchema, NOISE_LAYER_LABELS } from "./channels";
import { getGlobalPosition } from "../../../utils/utils.service";
import {
  addZone as svcAddZone,
  removeZone as svcRemoveZone,
  zoneOptions,
} from "../../../utils/zones.service";
import DeviceEditView from "../overlay-views/devices-edit.template.html?raw";
import { Device } from "./devices.model";
import { isPinned, togglePin } from "./pins.service";

const DeviceInputType: { [key in Device["deviceCategory"]]?: string } = {
  "evap-cooler": "button",
  "dimmable-light": "range",
  blinds: "range",
};

const SCROLL_THRESHOLD = 5;

/** The "saved" toast per edited field (the field key itself is never shown). */
const SAVED_MESSAGES: Record<string, string> = {
  name: "Nombre guardado",
  manual: "Modo guardado",
};

/** Stepper origin when a cooler somehow has no numeric target yet (matches the
 * server's Node.initialValue default). Not a display fallback — the template shows
 * the real value; this only seeds the first ± press. */
const DEFAULT_TARGET = 26;

/** Sleep-sound layer, the wire/blob shape (docs/plans/SATELLITE_SLEEP_SOUNDS.md
 * Data model & wire contract) — always the complete 6-entry roster, in order. */
type NoiseLayer = { id: string; on: boolean; level: number };

/** Title-case a raw id ("some-thing" -> "Some Thing") — the fallback label for a
 * layer NOISE_LAYER_LABELS doesn't recognize (a future v2 pack id), so an unknown
 * layer still shows a real word instead of disappearing from the sheet. */
function titleCase(id: string): string {
  return id
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** Decorate the mix array with display labels for the sheet's layer rows — kept
 * BESIDE data.value (never inside it, M4): overlay-modal.ts wholesale-replaces
 * data.value from the store's blob on every WS echo, which would wipe a label
 * decorated into the value object the instant the device next reports. */
function buildNoiseRows(device: any): (NoiseLayer & { label: string })[] {
  const layers: NoiseLayer[] = device?.value?.noiseLayers ?? [];
  return layers.map((l) => ({
    ...l,
    label: NOISE_LAYER_LABELS[l.id] ?? titleCase(l.id),
  }));
}

// Sleep timer <select> options, minutes (0 = off).
const NOISE_TIMER_MINUTES = [0, 15, 30, 45, 60, 90, 120];

/** Options for the "Sleep timer" <select>, current-value-first — bindrjs can't
 * reliably drive :selected (§14 gotcha 2), so we lean on the browser
 * auto-selecting the first option instead (same trick as zoneOptions). An
 * off-roster current value (shouldn't happen; defensive) sorts to "Off". */
function noiseTimerOptions(current: number): number[] {
  const cur = NOISE_TIMER_MINUTES.includes(current) ? current : NOISE_TIMER_MINUTES[0];
  return [cur, ...NOISE_TIMER_MINUTES.filter((m) => m !== cur)];
}

const pad2 = (h: number) => (h < 10 ? "0" + h : "" + h) + ":00";
/** Hour options for a quiet-hours <select>, current value first (the same trick as
 * noiseTimerOptions: bindrjs can't drive :selected, the browser picks the first). */
function hourOptions(current: number): { v: string; label: string }[] {
  const hours = Array.from({ length: 24 }, (_, h) => h);
  return [current, ...hours.filter((h) => h !== current)].map((h) => ({ v: h + "", label: pad2(h) }));
}

const LISTEN_WHY: Record<string, string> = {
  house_off: "La casa no está escuchando ningún cuarto.",
  room_off: "La casa no está escuchando este cuarto.",
  paused: "En pausa por un rato: alguien lo pidió por voz.",
  quiet_hours: "Cerrado por ahora: son horas de silencio.",
  sleep_sounds: "En silencio por ahora: están sonando los sonidos para dormir.",
};

/** The listen-mode block of the satellite sheet, as plain data the template reads:
 * the on/off state, a one-line note on what is happening now, and the two hour selects. */
function listenView(room: ListenRoom) {
  const [from, to] = room.quiet;
  return {
    listen: {
      on: room.on,
      own: room.own_quiet,
      note: room.why ? LISTEN_WHY[room.why] : "Escuchando. Solo habla cuando ayuda.",
      quietNote: room.own_quiet
        ? `De ${pad2(from)} a ${pad2(to)} no habla por su cuenta y el micrófono se cierra en este cuarto.`
        : `Igual que la casa: de ${pad2(from)} a ${pad2(to)}.`,
    },
    listenFrom: hourOptions(from),
    listenTo: hourOptions(to),
    listenQuiet: [from, to],
  };
}

export class DevicesServiceClass {
  originalValue = 0;
  touchStartPosition = 0;
  currentTouchPosition = 0;
  initialY = 0;
  currentY = 0;
  initialScroll = 0;
  scrollChange = 0;
  recordSwipe = false;
  swipeOnAxis: "clientX" | "clientY" = "clientX";
  currentTimeout: any;

  constructor() {}

  deviceTouchStart(event: any, device: Device) {
    const listElement = window.document.getElementById("tab-content");
    this.initialScroll = listElement?.scrollTop || 0;
    this.recordSwipe = false;

    let rect = getGlobalPosition(event.target);
    this.touchStartPosition = event.touches[0][this.swipeOnAxis];
    this.initialY = event.touches[0]["clientY"];

    let inputType: any = "text";
    if (device.type === "value") {
      inputType = DeviceInputType[device.deviceCategory];
    }

    const parsedRanges = this.parseOperationalRanges(device.operationalRanges);

    this.currentTimeout = setTimeout(() => {
      this.recordSwipe = true;
      if (!this.originalValue && device.deviceCategory === "evap-cooler") {
        this.originalValue = device.value;
      }

      if (!this.originalValue && device.deviceCategory !== "evap-cooler") {
        this.originalValue = parseInt(device.value);
      }

      this.loadListen(device);
      openOverlay({
        template: DeviceEditView,
        data: {
          ...device,
          inputType,
          parsedRanges,
          pinned: isPinned(device.id),
          // Options for the zone <select>, current value ordered first (see
          // zoneOptions). Picks from the shared registry instead of free-typing.
          zoneOptions: zoneOptions(device.zone, store.get("zones")),
          // Sleep sounds (SATELLITE_SLEEP_SOUNDS 6.4): decorated layer rows +
          // current-value-first timer options, kept beside value (M4).
          noiseRows: buildNoiseRows(device),
          noiseTimerOptions: noiseTimerOptions(Number((device.value ?? {}).noiseTimerMin) || 0),
        },
        actions: {
          saveProp: this.saveProp.bind(this),
          updateDevice: this.updateDevice.bind(this),
          configureBlinds: this.configureBlinds.bind(this),
          updateEvapCoolerTarget: this.updateEvapCoolerTarget.bind(this),
          setCoolerChannel: this.setCoolerChannel.bind(this),
          setSatChannel: this.setSatChannel.bind(this),
          setNoiseLevel: this.setNoiseLevel.bind(this),
          toggleNoiseLayer: this.toggleNoiseLayer.bind(this),
          setNoiseLayerLevel: this.setNoiseLayerLevel.bind(this),
          setNoiseTimer: this.setNoiseTimer.bind(this),
          setListen: this.setListen.bind(this),
          setListenQuiet: this.setListenQuiet.bind(this),
          clearListenQuiet: this.clearListenQuiet.bind(this),
          saveOperationalRanges: this.saveOperationalRanges.bind(this),
          removeOperationalRange: this.removeOperationalRange.bind(this),
          saveZone: this.saveZone.bind(this),
          addZone: this.addZone.bind(this),
          removeZone: this.removeZone.bind(this),
          togglePin: this.togglePin.bind(this),
        },
        startRect: rect,
        padding: { x: 6, y: 50 },
      });
    }, 600);
  }

  /** Pin/unpin from the detail sheet — reflects the new state back into the
   * open overlay (the board's Pinned strip follows via the pins:changed bus). */
  togglePin(data: any) {
    updateOverlayData({ ...data, pinned: togglePin(data.id) });
  }

  deviceTouchMove(event: TouchEvent, device: Device) {
    const newTouchPositionX: any = event.touches[0][this.swipeOnAxis];
    const newY = event.touches[0]["clientY"];

    this.currentTouchPosition = newTouchPositionX - this.touchStartPosition;
    this.currentY = Math.abs(newY - this.initialY);

    const listElement = window.document.getElementById("tab-content");
    this.scrollChange = Math.abs(
      listElement?.scrollTop || 0 - this.initialScroll,
    );

    const calculated = Math.round(
      this.originalValue + this.currentTouchPosition / 2,
    );
    const newValue = calculated < 0 ? 0 : calculated > 100 ? 100 : calculated;

    // Scroll threshold to avoid activating elements while scrolling
    if (this.scrollChange >= SCROLL_THRESHOLD) {
      clearTimeout(this.currentTimeout);
    }

    if (
      this.recordSwipe &&
      device.type === "value" &&
      newValue >= 0 &&
      newValue <= 100
    ) {
      device.value = newValue;
      updateOverlayData({ ...device, value: newValue });
      if (newValue % 10 === 0) {
        this.updateDevice(device);
      }
    }
  }

  deviceTouchEnd(event: any, device: Device) {
    if (this.recordSwipe && device.type === "value") {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.recordSwipe = false;
      this.originalValue = 0;
      setTimeout(() => {
        this.updateDevice(device);
      }, 50);
      return;
    }

    if (this.currentTimeout) clearTimeout(this.currentTimeout);

    if (this.recordSwipe && device.type === "boolean") return;

    if (
      this.scrollChange >= SCROLL_THRESHOLD ||
      this.currentY >= SCROLL_THRESHOLD
    ) {
      this.scrollChange = 0;
      this.initialY = 0;
      this.currentY = 0;
      return;
    }
  }

  /** The name / zone / pin block every device sheet shares: its data and its actions.
   *  The printer's own sheet carries it too, so a printer has a single sheet. */
  sheetSettings(device: Device) {
    return {
      data: { pinned: isPinned(device.id), zoneOptions: zoneOptions(device.zone, store.get("zones")) },
      actions: {
        saveProp: this.saveProp.bind(this),
        saveZone: this.saveZone.bind(this),
        addZone: this.addZone.bind(this),
        removeZone: this.removeZone.bind(this),
        togglePin: this.togglePin.bind(this),
      },
    };
  }

  editClick(event: any, device: Device) {
    const parsedRanges = this.parseOperationalRanges(device.operationalRanges);
    let rect = getGlobalPosition(event.target);
    let inputType = DeviceInputType[device.deviceCategory];

    this.loadListen(device);
    openOverlay({
      template: DeviceEditView,
      data: {
        ...device,
        icon: device.icon || "iconoir-electronics-chip",
        inputType,
        parsedRanges,
        pinned: isPinned(device.id),
        // Options for the zone <select>, current value ordered first (see
        // zoneOptions). Picks from the shared registry instead of free-typing.
        zoneOptions: zoneOptions(device.zone, store.get("zones")),
        // Sleep sounds (SATELLITE_SLEEP_SOUNDS 6.4): decorated layer rows +
        // current-value-first timer options, kept beside value (M4).
        noiseRows: buildNoiseRows(device),
        noiseTimerOptions: noiseTimerOptions(Number((device.value ?? {}).noiseTimerMin) || 0),
      },
      actions: {
        saveProp: this.saveProp.bind(this),
        updateDevice: this.updateDevice.bind(this),
        configureBlinds: this.configureBlinds.bind(this),
        updateEvapCoolerTarget: this.updateEvapCoolerTarget.bind(this),
        setCoolerChannel: this.setCoolerChannel.bind(this),
        setSatChannel: this.setSatChannel.bind(this),
        setNoiseLevel: this.setNoiseLevel.bind(this),
        toggleNoiseLayer: this.toggleNoiseLayer.bind(this),
        setNoiseLayerLevel: this.setNoiseLayerLevel.bind(this),
        setNoiseTimer: this.setNoiseTimer.bind(this),
        setListen: this.setListen.bind(this),
        setListenQuiet: this.setListenQuiet.bind(this),
        clearListenQuiet: this.clearListenQuiet.bind(this),
        saveOperationalRanges: this.saveOperationalRanges.bind(this),
        removeOperationalRange: this.removeOperationalRange.bind(this),
        saveZone: this.saveZone.bind(this),
        addZone: this.addZone.bind(this),
        removeZone: this.removeZone.bind(this),
        togglePin: this.togglePin.bind(this),
      },
      startRect: rect,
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
    const range = channelSchema("evap-cooler")?.find((s) => s.key === "target")?.range;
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

  /** Listen mode (docs/plans/LISTEN_MODE.md): the satellite sheet shows whether the house
   * hears this room and its quiet hours. Fetched after the sheet opens (the listen service
   * is a separate process; when it is down the block simply never appears) and painted
   * onto the CURRENT overlay blob, never the stale snapshot from before the await. */
  loadListen(device: any) {
    if (device?.deviceCategory !== "voice-satellite" || !device.zone) return;
    getListenRoom(device.zone).then((room) => this.paintListen(device.id, room));
  }

  private paintListen(deviceId: string, room: ListenRoom | null) {
    const live = getOverlayData();
    if (!room || !live || live.id !== deviceId) return;
    updateOverlayData({ ...live, ...listenView(room) });
  }

  private writeListen(device: any, body: { on?: boolean; quiet?: [number, number] | null }) {
    return setListenRoom({ zone: device.zone, ...body }).then((room) => {
      if (!room) showToaster({ message: "No se pudo cambiar la escucha de este cuarto", from: "bottom", timer: 2500 });
      else this.paintListen(device.id, room);
    });
  }

  setListen(device: any, on: boolean) {
    return this.writeListen(device, { on });
  }

  /** One of the two hour selects changed; the other keeps its current value. */
  setListenQuiet(device: any, which: "from" | "to", value: string) {
    const cur = [...(device.listenQuiet ?? [21, 8])];
    const next: [number, number] = which === "from" ? [Number(value), Number(cur[1])] : [Number(cur[0]), Number(value)];
    return this.writeListen(device, { quiet: next });
  }

  clearListenQuiet(device: any) {
    return this.writeListen(device, { quiet: null });
  }

  /** Sleep sounds — master loudness (0-100, a digital gain applied before the
   * mixer's saturation stage — NOT the codec `volume`, locked decision 5 / R7).
   * The range input hands us a string; coerce before sending. */
  setNoiseLevel(device: any, value: string | number) {
    return this.writeOverlayNoise(device, { level: Math.round(Number(value)) });
  }

  /** Sleep sounds — one layer's on/off switch. Negates the CURRENT on state
   * INSIDE this action, not in the template (m11): the template passes the
   * primitive `l.on` (bindrjs only substitutes a loop var before `.`/`)` — §14
   * gotcha 1 — so `!l.on` inline in the handler call is exactly the substitution
   * failure this signature avoids). Rebuilds the complete 6-entry roster with
   * just that one entry changed, since /device-noise-mix replaces `noiseLayers`
   * wholesale (R4 / 5.5) — a partial array would silently drop the rest. */
  toggleNoiseLayer(device: any, id: string, currentOn: boolean, level: number) {
    return this.writeOverlayNoise(device, { layers: this.nextLayers(device, id, !currentOn, level) });
  }

  /** Sleep sounds — one layer's level slider. Committing a level also forces
   * that layer ON (dragging a muted layer's slider should audibly wake it). */
  setNoiseLayerLevel(device: any, id: string, value: string | number) {
    const level = Math.round(Number(value));
    return this.writeOverlayNoise(device, { layers: this.nextLayers(device, id, true, level) });
  }

  /** Sleep sounds — the timer <select> (minutes; 0 = off). */
  setNoiseTimer(device: any, value: string | number) {
    return this.writeOverlayNoise(device, { timerMin: Math.round(Number(value)) });
  }

  /** The complete, roster-ordered layer array with exactly one entry changed —
   * noiseLayers is authoritative-and-complete end to end (R4, 5.5's "replaces
   * wholesale"), so every layer write must carry all six, never just the one
   * that changed. */
  private nextLayers(device: any, id: string, on: boolean, level: number) {
    const current: { id: string; on: boolean; level: number }[] = device.value?.noiseLayers ?? [];
    return current.map((l) => (l.id === id ? { id, on, level } : { ...l }));
  }

  /** Sleep-sound mix write from the detail overlay (SATELLITE_SLEEP_SOUNDS 6.4):
   * mirrors writeOverlayChannel's optimistic-fold/POST/revert shape, but rides
   * the dedicated /device-noise-mix curation route (R3) instead of the channel
   * bus — the layer mix is dashboard-curated only, never automation/voice-facing.
   * Optimistic value is a NEWLY BUILT object with a NEW noiseLayers array (never
   * mutate — the bindrjs clone rule / §14 gotcha 3), and noiseRows/
   * noiseTimerOptions are rebuilt alongside it so the rows/select stay in sync. */
  private writeOverlayNoise(
    device: any,
    patch: { layers?: NoiseLayer[]; level?: number; timerMin?: number },
  ) {
    const previous = device.value;
    const paint = (value: any) =>
      updateOverlayData({
        ...device,
        value,
        noiseRows: buildNoiseRows({ value }),
        noiseTimerOptions: noiseTimerOptions(Number(value?.noiseTimerMin) || 0),
      });

    const nextValue: any = { ...(previous ?? {}) };
    if (patch.level !== undefined) nextValue.noiseLevel = patch.level;
    if (patch.timerMin !== undefined) nextValue.noiseTimerMin = patch.timerMin;
    if (patch.layers) nextValue.noiseLayers = patch.layers.map((l) => ({ ...l }));
    paint(nextValue);

    return setSatelliteNoiseMix(device.id, patch)
      .then((res) => {
        if (!res.success) {
          paint(previous);
          showToaster({ message: "Algo salió mal", from: "bottom", timer: 2000 });
        }
        return res;
      })
      .catch(() => {
        paint(previous);
        showToaster({ message: "No se pudo conectar con el dispositivo", from: "bottom", timer: 2000 });
        return { success: false };
      });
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

  /** Persist the dropdown's selected zone. Re-orders zoneOptions so the chosen
   * value stays first (= selected) across the overlay re-render. */
  saveZone(data: any) {
    const el = document.getElementById(data.id + "_zone") as HTMLSelectElement | null;
    const value = el?.value ?? "";
    data.zone = value;
    submitDataChange(data.id, "devices", "zone", value);
    updateOverlayData({ ...data, zoneOptions: zoneOptions(value, store.get("zones")) });
  }

  /** Add a new zone to the shared registry and assign it to this device. */
  async addZone(data: any) {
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
  async removeZone(data: any) {
    if (!data.zone) return;
    const zones = await svcRemoveZone(data.zone);
    data.zone = "";
    submitDataChange(data.id, "devices", "zone", "");
    updateOverlayData({ ...data, zoneOptions: zoneOptions("", zones) });
  }

  /** Debounce timers per `${id}:${prop}` — the rename field calls saveProp on
   * EVERY keystroke (`:oninput`), which used to fire one POST + one toast per
   * character (audit D21). The reactive echo lands immediately; the network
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

  saveOperationalRanges(device: Device) {
    let elements: HTMLInputElement[] = [
      document.getElementById(
        device.id + "_operationalRangesFrom",
      ) as HTMLInputElement,
      document.getElementById(
        device.id + "_operationalRangesTo",
      ) as HTMLInputElement,
    ];

    const start = elements[0].value;
    const end = elements[1].value;
    const range = [start, end].join("-");

    if (!start || !end) {
      showToaster({
        from: "bottom",
        message: "Falta la hora de inicio o la de fin",
        timer: 3000,
      });
      return;
    }
    const startValue = parseInt(start.split(":").join(""));
    const endValue = parseInt(end.split(":").join(""));
    if (startValue > endValue) {
      showToaster({
        from: "bottom",
        message: "El horario no es válido: el inicio va antes que el fin",
        timer: 3000,
      });
      return;
    }

    device.operationalRanges.push(range);
    const parsedRanges = this.parseOperationalRanges(device.operationalRanges);
    updateOverlayData({ ...device, parsedRanges });

    submitDataChange(
      device.id,
      "devices",
      "operationalRanges",
      device.operationalRanges,
    );
  }

  removeOperationalRange(device: Device, index: any) {
    if (device.operationalRanges.length === 1) {
      device.operationalRanges = [];
    } else {
      device.operationalRanges.splice(index, 1);
    }

    const parsedRanges = this.parseOperationalRanges(device.operationalRanges);
    updateOverlayData({ ...device, parsedRanges });
    submitDataChange(
      device.id,
      "devices",
      "operationalRanges",
      device.operationalRanges,
    );
  }

  updateCameraSetting(property: string, ip: string, value: string) {
    return fetch("http://" + ip + ":81/settings", {
      method: "POST",
      body: JSON.stringify({
        var: property,
        val: value,
      }),
    })
      .then((res) => res.json())
      .then((result) => {
        console.log(result);
      });
  }

  getDeviceById(id: string): Device | null {
    return store.get('devices').find((device) => device.id === id) || null;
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

  parseOperationalRanges(operationalRanges: string[]) {
    const rangesForGraph: any = { am: [], pm: [] };

    function to12hLabelAndDecimal(hour24: number) {
      // Extract hour and minutes as integers
      const hourInt = Math.floor(hour24) % 24; // 0-23
      const minuteDecimal = hour24 - Math.floor(hour24);
      const minutes = Math.round(minuteDecimal * 60);

      // Convert to 12h hour for label
      let hour12 = hourInt % 12;
      if (hour12 === 0) hour12 = 12;

      // Format label with zero-padded HH:MM
      const labelHour = hour12.toString().padStart(2, "0");
      const labelMinutes = minutes.toString().padStart(2, "0");
      const label = `${labelHour}:${labelMinutes}`;

      // Decimal hour for graph (0 to 12 scale)
      const decimal = ((hourInt % 12) + minutes / 60).toFixed(2);

      return { label, decimal };
    }

    operationalRanges.forEach((rangeStr) => {
      const [startStr, endStr] = rangeStr.split("-");
      const [startH, startM] = startStr.split(":").map(Number);
      const [endH, endM] = endStr.split(":").map(Number);

      const start24 = startH + startM / 60;
      const end24 = endH + endM / 60;

      if (end24 <= 12) {
        // Fully AM
        rangesForGraph.am.push({
          start: to12hLabelAndDecimal(start24),
          end: to12hLabelAndDecimal(end24),
        });
      } else if (start24 >= 12) {
        // Fully PM
        rangesForGraph.pm.push({
          start: to12hLabelAndDecimal(start24),
          end: to12hLabelAndDecimal(end24),
        });
      } else {
        // Crosses noon - split into AM and PM parts
        rangesForGraph.am.push({
          start: to12hLabelAndDecimal(start24),
          end: { label: "12:00", decimal: 12 },
        });
        rangesForGraph.pm.push({
          start: { label: "12:00", decimal: 0 },
          end: to12hLabelAndDecimal(end24),
        });
      }
    });

    return rangesForGraph;
  }
}
export const DevicesService = new DevicesServiceClass();
