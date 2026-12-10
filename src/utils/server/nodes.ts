import { server, headers, authedFetch } from "./base";

export type BlindsConfigureActions =
  | "spin"
  | "switch-direction"
  | "home-position"
  | "set-limit";

interface ServerResponse {
  data: any;
  success: boolean;
}

export function toggleServerDevice(device: any): Promise<ServerResponse> {
  return new Promise((resolve, reject) => {
    return authedFetch(server + "device-update", {
      method: "POST",
      body: JSON.stringify({
        id: device.id,
        value: device.value,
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

/** Channel-addressed device write. Posts {id, channel, value} to
 * /device-update; the hub routes it to that one channel via node.setChannel. */
export function setServerChannel(
  id: string,
  channel: string,
  value: boolean | number,
): Promise<ServerResponse> {
  return authedFetch(server + "device-update", {
    method: "POST",
    body: JSON.stringify({ id, channel, value }),
  })
    .then((res) => res.json())
    .then((result) => ({ data: result, success: !!result }));
}

/** Sleep-sound layer-mix write (SATELLITE_SLEEP_SOUNDS R3): device *curation*, the
 * same family as /device-blinds-configure — deliberately off the channel bus, so
 * it never latches the `manual` lock. `layers`, when present, must be the
 * COMPLETE 6-entry roster (the hub replaces `noiseLayers` wholesale). */
export function setSatelliteNoiseMix(
  id: string,
  patch: { layers?: { id: string; on: boolean; level: number }[]; level?: number; timerMin?: number },
): Promise<ServerResponse> {
  return authedFetch(server + "device-noise-mix", {
    method: "POST",
    body: JSON.stringify({ id, ...patch }),
  })
    .then((res) => res.json())
    .then((result) => ({ data: result, success: !!result }));
}

export function submitDataChange(
  id: string,
  type: "devices" | "sensors",
  prop: string,
  value: any,
) {
  return authedFetch(server + `${type}-data-set`, {
    method: "POST",
    body: JSON.stringify({
      id,
      data: {
        [prop]: value,
      },
    }),
  }).then(() => true);
}

export function getDeviceProgrammableActions(id: string) {
  return fetch(server + "device-get-actions", {
    method: "POST",
    headers,
    body: JSON.stringify({
      id,
    }),
  })
    .then((res) => res.json())
    .then((actions) => {
      return actions;
    });
}

export async function calibrateSensor(id: string) {
  const res = await authedFetch(server + "sensor-calibrate", {
    method: "POST",
    body: JSON.stringify({ id }),
  });
  const data = await res.json().catch(() => ({}));
  // The hub returns 400 (IP unknown / sensor not found), 409 (already
  // calibrating) or 5xx (device unreachable). Surface those so the UI can
  // toast and revert, rather than spin forever waiting on progress that the
  // server never started polling for.
  if (!res.ok) {
    throw new Error(data?.error || `No se pudo calibrar (${res.status})`);
  }
  return data;
}

/** "Placed here": the climate sensor is at its permanent spot. The hub stamps
 * placedAt; the sensor node picks it up within ~10 s and restarts its on-site
 * self-heating calibration there (~3-4 h, three 15-min off cycles). */
export async function placeSensor(id: string) {
  const res = await authedFetch(server + "sensor-placed", {
    method: "POST",
    body: JSON.stringify({ id }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `No se pudo marcar como colocado (${res.status})`);
  return data;
}

/** Toggle a presence sensor's radar debug (engineering) mode. While on, the
 * device streams per-gate energies readable via fetchSensorBins. The device
 * auto-reverts after `secs`, so callers re-arm periodically to keep it live. */
export async function sensorDebug(id: string, on: boolean, secs = 60) {
  const res = await authedFetch(server + "sensor-debug", {
    method: "POST",
    body: JSON.stringify({ id, on, secs }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `No se pudo activar el diagnóstico del radar (${res.status})`);
  }
  return data;
}

/** One radar engineering frame + the per-gate thresholds (raw 10^(dB/10) scale). */
export type SensorBins = {
  ok: boolean;
  debug: boolean;       // engineering mode currently on
  starting?: boolean;   // mode switch still in progress on the device
  age_ms: number;       // ms since the frame was read; -1 = none yet
  dist_mm: number;      // radar-reported target distance (often 0)
  ot1?: number;         // raw hardware presence line
  presence: number;     // debounced presence as reported to the hub
  gate_m: number;       // meters per gate (0.7)
  bins: number[];
  thr_motion: number[];
  thr_micro: number[];
};

export async function fetchSensorBins(id: string): Promise<SensorBins> {
  const res = await fetch(server + "sensor-bins?id=" + encodeURIComponent(id));
  if (!res.ok) throw new Error(`No se pudieron leer los datos del radar (${res.status})`);
  return res.json();
}
