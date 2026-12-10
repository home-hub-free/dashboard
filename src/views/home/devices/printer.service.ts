// The 3D printer sheet (tile tap on a `printer` device): live camera, the running
// job with its controls, temperatures, the G-code library, and history.
//
// Where the data comes from:
//  - the device's value blob (state, progress, temperatures, file, layer, times)
//    arrives over the socket; the overlay modal already mirrors `data.value` from
//    `device:update`, so everything bound to `this.data.value.*` is live for free;
//  - files, history and link health are fetched from the hub's /printer/:id routes
//    and written BESIDE value (data.files, data.history, data.link) — never inside
//    it, since the modal replaces value wholesale on every report;
//  - the camera <img> is attached imperatively into an unbound container: a bound
//    :src would be re-set on re-render and restart the MJPEG stream (same rule as
//    the camera lightbox's <video>, camera-live/playback.ts).
import { getOverlayData, openOverlay } from "../../../components/overlay-modal/overlay-modal";
import { showToaster } from "../../../components/popup-message/popup-message";
import { getGlobalPosition } from "../../../utils/utils.service";
import {
  printerAction,
  printerCamUrl,
  printerDeleteFile,
  printerGet,
  printerUpload,
} from "../../../utils/server-handler";
import PrinterView from "../overlay-views/printer.template.html?raw";
import { Device } from "./devices.model";

const say = (message: string) => showToaster({ message, from: "bottom", timer: 2500 });

const ACTIVE = new Set(["heating", "printing", "paused", "uploading", "sd-printing"]);

/** A job is on the printer (running or paused). */
export function printerActive(state: unknown): boolean {
  return ACTIVE.has(String(state || ""));
}

const STATE_LABELS: Record<string, string> = {
  off: "Apagada",
  offline: "Sin conexión",
  idle: "En reposo",
  heating: "Calentando",
  printing: "Imprimiendo",
  paused: "En pausa",
  uploading: "Copiando a la SD",
  "sd-printing": "Imprimiendo desde la SD",
  done: "Terminada",
  cancelled: "Cancelada",
  error: "Error",
};

/** How a finished job's result reads in the history list (the raw `result`
 * stays the value compared in logic). */
const RESULT_LABELS: Record<string, string> = {
  done: "Terminada",
  cancelled: "Cancelada",
  error: "Error",
  failed: "Falló",
};

export function printerStateLabel(state: unknown): string {
  return STATE_LABELS[String(state || "")] ?? "Sin conexión";
}

/** "2h 26m", "14m", "40s"; "" for nothing. */
export function fmtDuration(seconds: unknown): string {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (!total) return "";
  const hour = Math.floor(total / 3600);
  const minute = Math.floor((total % 3600) / 60);
  if (hour) return `${hour}h ${String(minute).padStart(2, "0")}m`;
  if (minute) return `${minute}m`;
  return `${total}s`;
}

/** "cube50.gcode" → "cube50". */
function shortName(file: unknown): string {
  return String(file || "").replace(/\.(gcode|gco|g)$/i, "");
}

/** The tile's one status line. */
export function printerStatusLine(value: any): string {
  const blob = value || {};
  const file = shortName(blob.file);
  const left = fmtDuration(blob.remainingS);
  switch (String(blob.state || "")) {
    case "printing":
    case "sd-printing":
      return [`Imprimiendo ${file}`.trim(), left ? `faltan ${left}` : ""].filter(Boolean).join(" · ");
    case "heating":
      return `Calentando${file ? ` · ${file}` : ""}`;
    case "paused":
      return `En pausa${file ? ` · ${file}` : ""}`;
    case "uploading":
      return `Copiando ${file} a la tarjeta SD`;
    case "done":
      return `Terminada${file ? ` · ${file}` : ""}`;
    case "cancelled":
      return `Cancelada${file ? ` · ${file}` : ""}`;
    case "error":
      return blob.error ? `Error · ${blob.error}` : "Error";
    case "idle":
      return "En reposo";
    default:
      return "Sin conexión";
  }
}

type FileRow = { name: string; title: string; meta: string; warning: string };

function fileRow(file: any): FileRow {
  const scan = file?.scan || {};
  const parts = [
    fmtDuration(scan.estimatedSeconds),
    scan.filamentMeters ? `${Number(scan.filamentMeters).toFixed(1)} m` : "",
    scan.layers ? `${scan.layers} capas` : "",
    scan.nozzleTemp ? `${scan.nozzleTemp}°${scan.bedTemp ? ` / ${scan.bedTemp}°` : ""}` : "",
  ].filter(Boolean);
  if (!parts.length && scan.bytes) parts.push(`${Math.max(1, Math.round(scan.bytes / 1024))} KB`);
  return {
    name: String(file?.name || ""),
    title: shortName(file?.name),
    meta: parts.join(" · "),
    warning: Array.isArray(scan.warnings) && scan.warnings.length ? String(scan.warnings[0]) : "",
  };
}

type HistoryRow = { key: string; title: string; meta: string; ok: boolean };

function historyRow(job: any, index: number): HistoryRow {
  const when = job?.started ? new Date(job.started) : null;
  const date =
    when && !isNaN(when.getTime())
      ? when.toLocaleString("es-MX", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
      : "";
  return {
    key: `${job?.started || index}`,
    title: shortName(job?.file),
    meta: [RESULT_LABELS[String(job?.result || "")] ?? String(job?.result || ""), fmtDuration(job?.seconds), date].filter(Boolean).join(" · "),
    ok: job?.result === "done",
  };
}

/** The open sheet's reactive data, only if it still belongs to this printer. */
function sheet(id: string): any | null {
  const data = getOverlayData();
  return data && data.id === id && data.printerSheet ? data : null;
}

/** `settings`: the generic device sheet's name / room actions and data (devices.service),
 * so the printer has one sheet and the tile's ⋯ opens the same one. */
export function openPrinterSheet(event: any, device: Device, settings: { data?: Record<string, unknown>; actions?: Record<string, unknown> } = {}) {
  const id = device.id;
  let poll: ReturnType<typeof setInterval> | null = null;

  const loadFiles = async () => {
    try {
      const body = await printerGet(id, "files");
      const data = sheet(id);
      if (!data) return;
      data.files = (body?.files || []).map(fileRow);
      data.filesLoaded = true;
    } catch {
      const data = sheet(id);
      if (data) data.filesLoaded = true;
    }
  };

  const loadHistory = async () => {
    try {
      const body = await printerGet(id, "history?limit=8");
      const data = sheet(id);
      if (data) data.history = (body?.jobs || []).map(historyRow);
    } catch {
      /* history is optional */
    }
  };

  // Link health and disk space are not in the value blob: read the node's own status.
  const loadLink = async () => {
    try {
      const status = await printerGet(id, "status");
      const data = sheet(id);
      if (!data) return;
      const free = Number(status?.disk?.freeBytes) || 0;
      data.link = {
        resends: Number(status?.job?.resends) || 0,
        timeouts: Number(status?.job?.timeouts) || 0,
        free: free ? `${(free / 1e9).toFixed(1)} GB libres` : "",
        version: String(status?.version || ""),
      };
    } catch {
      /* the tile already shows offline */
    }
  };

  const mountCamera = async () => {
    let ok = false;
    try {
      await printerGet(id, "camera");
      ok = true;
    } catch {
      ok = false;
    }
    const data = sheet(id);
    if (!data || !ok) return;
    data.hasCam = true;
    const mount = document.getElementById("printer-cam");
    if (!mount || mount.querySelector("img")) return;
    const img = document.createElement("img");
    img.alt = "";
    // A stream that drops (the phone slept, the wifi blinked) is never resumed by the
    // browser: start it again after an error and whenever the page comes back to the front.
    img.onerror = () => {
      mount.classList.add("cam-dead");
      if (camRetry) clearTimeout(camRetry);
      camRetry = setTimeout(restartCamera, 3000);
    };
    img.onload = () => mount.classList.remove("cam-dead");
    img.src = printerCamUrl(id, "stream");
    mount.appendChild(img);
    document.addEventListener("visibilitychange", onVisible);
  };

  let camRetry: ReturnType<typeof setTimeout> | null = null;
  const restartCamera = () => {
    const img = document.querySelector("#printer-cam img") as HTMLImageElement | null;
    if (!img || !sheet(id) || document.visibilityState !== "visible") return;
    img.src = `${printerCamUrl(id, "stream")}?t=${Date.now()}`;
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") restartCamera();
  };

  const unmountCamera = () => {
    document.removeEventListener("visibilitychange", onVisible);
    if (camRetry) clearTimeout(camRetry);
    camRetry = null;
    const img = document.querySelector("#printer-cam img") as HTMLImageElement | null;
    if (!img) return;
    img.onerror = null;
    img.src = ""; // drops the stream connection; the camera stops when nobody watches
    img.remove();
  };

  /** Run one hub action; a toast names what went wrong. */
  const act = async (action: string, body: Record<string, unknown>, failed: string): Promise<boolean> => {
    const data = sheet(id);
    if (!data || data.busy) return false;
    data.busy = action;
    const result = await printerAction(id, action, body);
    const after = sheet(id);
    if (after) after.busy = "";
    if (!result.ok) say(result.error ? `${failed}: ${result.error}` : failed);
    return result.ok;
  };

  const rect = getGlobalPosition(event.target);
  openOverlay({
    template: PrinterView,
    data: {
      ...device,
      ...(settings.data || {}),
      icon: "iconoir-printing-page",
      printerSheet: true,
      hasCam: false,
      files: [],
      filesLoaded: false,
      history: [],
      link: { resends: 0, timeouts: 0, free: "", version: "" },
      armed: "", // the file whose Print was tapped once (two-step start)
      confirmCancel: false,
      busy: "",
    },
    actions: {
      ...(settings.actions || {}),
      stateLabel: printerStateLabel,
      active: printerActive,
      duration: fmtDuration,
      shortName,
      // Elapsed on the node's clock + its estimate of what is left.
      total: (elapsed: unknown, left: unknown) =>
        Number(left) > 0 ? fmtDuration((Number(elapsed) || 0) + Number(left)) : "",
      temp: (now: unknown, target: unknown) => {
        const rounded = Math.round(Number(target) || 0);
        return `${Math.round(Number(now) || 0)}°${rounded > 0 ? ` → ${rounded}°` : ""}`;
      },
      percent: (percent: unknown) => `${Math.round(Number(percent) || 0)}%`,
      barStyle: (percent: unknown) => ({ width: `${Math.max(0, Math.min(100, Number(percent) || 0))}%` }),
      layerText: (layer: unknown, layers: unknown) => (Number(layers) > 0 ? `${Number(layer) || 0}/${layers}` : "—"),

      pause: () => act("pause", {}, "No se pudo pausar"),
      resume: () => act("resume", {}, "No se pudo reanudar"),
      armCancel: (data: any) => {
        data.confirmCancel = true;
      },
      keepPrinting: (data: any) => {
        data.confirmCancel = false;
      },
      cancel: async (data: any) => {
        data.confirmCancel = false;
        if (await act("cancel", {}, "No se pudo cancelar")) say("Impresión cancelada");
      },
      clearFault: () => act("clear-fault", {}, "No se pudo quitar el aviso"),

      armPrint: (data: any, name: string) => {
        data.armed = name;
      },
      disarm: (data: any) => {
        data.armed = "";
      },
      print: async (data: any, name: string) => {
        data.armed = "";
        if (await act("print", { file: name }, "No se pudo iniciar la impresión")) say(`Imprimiendo ${shortName(name)}`);
      },
      remove: async (_data: any, name: string) => {
        const done = await printerDeleteFile(id, name);
        if (!done.ok) say(done.error ? `No se pudo eliminar: ${done.error}` : "No se pudo eliminar el archivo");
        loadFiles();
      },
      pickFile: () => (document.getElementById("printer-upload") as HTMLInputElement | null)?.click(),
      upload: async (event: Event) => {
        const input = event.target as HTMLInputElement;
        const file = input.files?.[0];
        input.value = "";
        const data = sheet(id);
        if (!file || !data || data.busy) return;
        data.busy = "upload";
        const result = await printerUpload(id, file);
        const after = sheet(id);
        if (after) after.busy = "";
        say(result.ok ? `Se subió ${file.name}` : result.error ? `No se pudo subir: ${result.error}` : "No se pudo subir el archivo");
        loadFiles();
      },
    },
    onClose: () => {
      if (poll) clearInterval(poll);
      poll = null;
      unmountCamera();
    },
    startRect: rect,
    padding: { x: 20, y: 20 },
  });

  // The sheet's DOM exists a frame after open (and the open may first close another
  // overlay): give it a moment before touching it.
  setTimeout(() => {
    loadFiles();
    loadHistory();
    loadLink();
    mountCamera();
    poll = setInterval(() => {
      if (!sheet(id)) return;
      loadLink();
      loadHistory();
    }, 10000);
  }, 400);
}
