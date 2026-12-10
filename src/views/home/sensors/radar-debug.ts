import * as serverHandler from "../../../utils/server-handler";
import { drawBins, drawStatus } from "./radar-canvas";

/**
 * Live radar bins view for the presence-sensor detail overlay.
 *
 * Drives the device's bounded engineering-mode window via the hub
 * (POST /sensor-debug → device streams per-gate energies; GET /sensor-bins
 * proxies the latest frame) and draws it straight onto a <canvas>.
 *
 * The canvas is drawn imperatively — NOT through bindrjs — because frames
 * arrive at ~1.6 Hz and patching overlay data that often would re-render the
 * whole sheet (and wipe the canvas) on every frame. bindrjs re-renders from
 * unrelated patches are fine: the next poll tick redraws.
 *
 * Liveness = the canvas being in the DOM (plus the caller's alive() check).
 * When the overlay closes or the section unmounts, the tick finds no canvas
 * and shuts the device's debug window off. The device also self-expires, so
 * a killed tab can't strand the radar in engineering mode.
 */

const POLL_MS = 600;
const WINDOW_S = 60;          // device-side window per arm request
const REARM_MS = 25_000;      // re-arm well inside that window

export function radarCanvasId(sensorId: string): string {
  return `radar_bins_${sensorId}`;
}

type Session = {
  id: string;
  alive: () => boolean;
  timer?: ReturnType<typeof setTimeout>;
  lastArmAt: number;
  stopped: boolean;
};

let session: Session | null = null;

/** Arm the device's debug window and start the poll/draw loop. Throws if the
 * initial arm fails (device unreachable / not a debuggable sensor). */
export async function startRadarDebug(id: string, alive: () => boolean): Promise<void> {
  stopRadarDebug(); // one live view at a time
  await serverHandler.sensorDebug(id, true, WINDOW_S);
  const running: Session = { id, alive, lastArmAt: Date.now(), stopped: false };
  session = running;
  void tick(running);
}

/** Stop the loop; tells the device to leave engineering mode unless the
 * session is being abandoned because the start itself failed. */
export function stopRadarDebug(sendOff = true) {
  const running = session;
  if (!running) return;
  session = null;
  running.stopped = true;
  if (running.timer) clearTimeout(running.timer);
  if (sendOff) serverHandler.sensorDebug(running.id, false).catch(() => {});
}

async function tick(running: Session) {
  if (running.stopped) return;

  const canvas = document.getElementById(radarCanvasId(running.id)) as HTMLCanvasElement | null;
  if (!canvas || !running.alive()) {
    if (session === running) stopRadarDebug();
    return;
  }

  if (Date.now() - running.lastArmAt > REARM_MS) {
    running.lastArmAt = Date.now();
    serverHandler.sensorDebug(running.id, true, WINDOW_S).catch(() => {});
  }

  try {
    const frame = await serverHandler.fetchSensorBins(running.id);
    if (running.stopped) return;
    if (frame.starting || (frame.debug && frame.age_ms < 0)) {
      drawStatus(canvas, "Abriendo el diagnóstico del radar…");
    } else if (!frame.debug) {
      // Window expired (or the device rebooted) — force a re-arm next tick.
      running.lastArmAt = 0;
      drawStatus(canvas, "Se cerró el diagnóstico del radar. Abriendo otra vez…");
    } else {
      drawBins(canvas, frame);
    }
  } catch {
    if (!running.stopped) drawStatus(canvas, "El sensor no responde…");
  }

  if (!running.stopped) running.timer = setTimeout(() => void tick(running), POLL_MS);
}
