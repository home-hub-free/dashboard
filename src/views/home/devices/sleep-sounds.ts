/** The sleep-sounds block of a satellite's sheet: its layer rows, its timer, and the writes to the mix. */
import { updateOverlayData } from "../../../components/overlay-modal/overlay-modal";
import { showToaster } from "../../../components/popup-message/popup-message";
import { setSatelliteNoiseMix } from "../../../utils/server-handler";
import { titleCaseKey } from "./channels";

/** Display labels for the firmware's fixed v1 layer roster (devices/voice-satellite/
 * src/noise.cpp — keep the two in lockstep). An id the dashboard doesn't recognize
 * (a future v2 pack layer) falls back to a title-cased raw id in buildNoiseRows
 * rather than disappearing from the sheet. */
const NOISE_LAYER_LABELS: Record<string, string> = {
  white: "Ruido blanco",
  pink: "Ruido rosa",
  brown: "Ruido café",
  rain: "Lluvia",
  fan: "Ventilador",
  ocean: "Mar",
  "rain-drizzle": "Llovizna",
  "rain-heavy": "Lluvia fuerte",
  "ocean-calm": "Mar en calma",
  "ocean-surf": "Olas",
  wind: "Viento",
  crickets: "Grillos",
  stream: "Arroyo",
  thunder: "Truenos",
  seagulls: "Gaviotas",
  birds: "Pájaros",
};

/** Sleep-sound layer, the wire/blob shape (docs/plans/SATELLITE_SLEEP_SOUNDS.md
 * Data model & wire contract) — always the complete 6-entry roster, in order. */
type NoiseLayer = { id: string; on: boolean; level: number };

/** Decorate the mix array with display labels for the sheet's layer rows — kept
 * BESIDE data.value (never inside it, M4): overlay-modal.ts wholesale-replaces
 * data.value from the store's blob on every WS echo, which would wipe a label
 * decorated into the value object the instant the device next reports. A layer
 * NOISE_LAYER_LABELS doesn't recognize (a future v2 pack id) gets its title-cased
 * id, so it still shows a real word instead of disappearing from the sheet. */
export function buildNoiseRows(device: any): (NoiseLayer & { label: string })[] {
  const layers: NoiseLayer[] = device?.value?.noiseLayers ?? [];
  return layers.map((layer) => ({
    ...layer,
    label: NOISE_LAYER_LABELS[layer.id] ?? titleCaseKey(layer.id),
  }));
}

// Sleep timer <select> options, minutes (0 = off).
const NOISE_TIMER_MINUTES = [0, 15, 30, 45, 60, 90, 120];

/** Options for the "Sleep timer" <select>, current-value-first — bindrjs can't
 * reliably drive :selected (§14 gotcha 2), so we lean on the browser
 * auto-selecting the first option instead (same trick as zoneOptions). An
 * off-roster current value (shouldn't happen; defensive) sorts to "Off". */
export function noiseTimerOptions(current: number): number[] {
  const cur = NOISE_TIMER_MINUTES.includes(current) ? current : NOISE_TIMER_MINUTES[0];
  return [cur, ...NOISE_TIMER_MINUTES.filter((minute) => minute !== cur)];
}

/** The complete, roster-ordered layer array with exactly one entry changed —
 * noiseLayers is authoritative-and-complete end to end (R4, 5.5's "replaces
 * wholesale"), so every layer write must carry all six, never just the one
 * that changed. */
function nextLayers(device: any, id: string, on: boolean, level: number) {
  const current: { id: string; on: boolean; level: number }[] = device.value?.noiseLayers ?? [];
  return current.map((layer) => (layer.id === id ? { id, on, level } : { ...layer }));
}

/** Sleep-sound mix write from the detail overlay (SATELLITE_SLEEP_SOUNDS 6.4):
 * mirrors writeOverlayChannel's optimistic-fold/POST/revert shape, but rides
 * the dedicated /device-noise-mix curation route (R3) instead of the channel
 * bus — the layer mix is dashboard-curated only, never automation/voice-facing.
 * Optimistic value is a NEWLY BUILT object with a NEW noiseLayers array (never
 * mutate — the bindrjs clone rule / §14 gotcha 3), and noiseRows/
 * noiseTimerOptions are rebuilt alongside it so the rows/select stay in sync. */
function writeOverlayNoise(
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
  if (patch.layers) nextValue.noiseLayers = patch.layers.map((layer) => ({ ...layer }));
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

/** Sleep sounds — master loudness (0-100, a digital gain applied before the
 * mixer's saturation stage — NOT the codec `volume`, locked decision 5 / R7).
 * The range input hands us a string; coerce before sending. */
export function setNoiseLevel(device: any, value: string | number) {
  return writeOverlayNoise(device, { level: Math.round(Number(value)) });
}

/** Sleep sounds — one layer's on/off switch. Negates the CURRENT on state
 * INSIDE this action, not in the template (m11): the template passes the
 * primitive `l.on` (bindrjs only substitutes a loop var before `.`/`)` — §14
 * gotcha 1 — so `!l.on` inline in the handler call is exactly the substitution
 * failure this signature avoids). Rebuilds the complete 6-entry roster with
 * just that one entry changed, since /device-noise-mix replaces `noiseLayers`
 * wholesale (R4 / 5.5) — a partial array would silently drop the rest. */
export function toggleNoiseLayer(device: any, id: string, currentOn: boolean, level: number) {
  return writeOverlayNoise(device, { layers: nextLayers(device, id, !currentOn, level) });
}

/** Sleep sounds — one layer's level slider. Committing a level also forces
 * that layer ON (dragging a muted layer's slider should audibly wake it). */
export function setNoiseLayerLevel(device: any, id: string, value: string | number) {
  const level = Math.round(Number(value));
  return writeOverlayNoise(device, { layers: nextLayers(device, id, true, level) });
}

/** Sleep sounds — the timer <select> (minutes; 0 = off). */
export function setNoiseTimer(device: any, value: string | number) {
  return writeOverlayNoise(device, { timerMin: Math.round(Number(value)) });
}
