// The 3D printer sheet: what it loads, and what its buttons do. Where the data
// comes from is described in printer.service.ts.
import { getOverlayData, openOverlay } from "../../../components/overlay-modal/overlay-modal";
import { showToaster } from "../../../components/popup-message/popup-message";
import { printerAction, printerDeleteFile, printerGet, printerUpload } from "../../../utils/server/printer";
import { getGlobalPosition } from "../../../utils/utils.service";
import PrinterView from "../overlay-views/printer.template.html?raw";
import { Device } from "./devices.model";
import { PrinterCamera } from "./printer-camera";
import { fileRow, fmtDuration, historyRow, printerActive, printerStateLabel, shortName } from "./printer.service";

type SheetSettings = { data?: Record<string, unknown>; actions?: Record<string, unknown> };

const say = (message: string) => showToaster({ message, from: "bottom", timer: 2500 });

/** The open sheet's reactive data, only if it still belongs to this printer. */
function sheet(id: string): any | null {
  const data = getOverlayData();
  return data && data.id === id && data.printerSheet ? data : null;
}

async function loadFiles(id: string) {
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
}

async function loadHistory(id: string) {
  try {
    const body = await printerGet(id, "history?limit=8");
    const data = sheet(id);
    if (data) data.history = (body?.jobs || []).map(historyRow);
  } catch {
    /* history is optional */
  }
}

/** Link health and disk space are not in the value blob: read the node's own status. */
async function loadLink(id: string) {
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
}

async function showCamera(id: string, camera: PrinterCamera) {
  const exists = await camera.exists();
  const data = sheet(id);
  if (!data || !exists) return;
  data.hasCam = true;
  camera.mount();
}

/** Run one hub action; a toast names what went wrong. */
async function act(id: string, action: string, body: Record<string, unknown>, failed: string): Promise<boolean> {
  const data = sheet(id);
  if (!data || data.busy) return false;
  data.busy = action;
  const result = await printerAction(id, action, body);
  const after = sheet(id);
  if (after) after.busy = "";
  if (!result.ok) say(result.error ? `${failed}: ${result.error}` : failed);
  return result.ok;
}

async function upload(id: string, event: Event) {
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
  loadFiles(id);
}

/** How the sheet writes its numbers. */
const FORMAT_ACTIONS = {
  stateLabel: printerStateLabel,
  active: printerActive,
  duration: fmtDuration,
  shortName,
  // Elapsed on the node's clock + its estimate of what is left.
  total: (elapsed: unknown, left: unknown) => (Number(left) > 0 ? fmtDuration((Number(elapsed) || 0) + Number(left)) : ""),
  temp: (now: unknown, target: unknown) => {
    const rounded = Math.round(Number(target) || 0);
    return `${Math.round(Number(now) || 0)}°${rounded > 0 ? ` → ${rounded}°` : ""}`;
  },
  percent: (percent: unknown) => `${Math.round(Number(percent) || 0)}%`,
  barStyle: (percent: unknown) => ({ width: `${Math.max(0, Math.min(100, Number(percent) || 0))}%` }),
  layerText: (layer: unknown, layers: unknown) => (Number(layers) > 0 ? `${Number(layer) || 0}/${layers}` : "—"),
};

/** The running job's buttons. Cancel is two steps. */
function jobActions(id: string) {
  return {
    pause: () => act(id, "pause", {}, "No se pudo pausar"),
    resume: () => act(id, "resume", {}, "No se pudo reanudar"),
    armCancel: (data: any) => {
      data.confirmCancel = true;
    },
    keepPrinting: (data: any) => {
      data.confirmCancel = false;
    },
    cancel: async (data: any) => {
      data.confirmCancel = false;
      if (await act(id, "cancel", {}, "No se pudo cancelar")) say("Impresión cancelada");
    },
    clearFault: () => act(id, "clear-fault", {}, "No se pudo quitar el aviso"),
  };
}

/** The G-code library's buttons. Print is two steps. */
function fileActions(id: string) {
  return {
    armPrint: (data: any, name: string) => {
      data.armed = name;
    },
    disarm: (data: any) => {
      data.armed = "";
    },
    print: async (data: any, name: string) => {
      data.armed = "";
      if (await act(id, "print", { file: name }, "No se pudo iniciar la impresión")) say(`Imprimiendo ${shortName(name)}`);
    },
    remove: async (_data: any, name: string) => {
      const done = await printerDeleteFile(id, name);
      if (!done.ok) say(done.error ? `No se pudo eliminar: ${done.error}` : "No se pudo eliminar el archivo");
      loadFiles(id);
    },
    pickFile: () => (document.getElementById("printer-upload") as HTMLInputElement | null)?.click(),
    upload: (event: Event) => upload(id, event),
  };
}

function sheetData(device: Device, settings: SheetSettings) {
  return {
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
  };
}

/** Fill the sheet, then keep its link health and history fresh every 10 s. */
function startLoading(id: string, camera: PrinterCamera): ReturnType<typeof setInterval> {
  loadFiles(id);
  loadHistory(id);
  loadLink(id);
  showCamera(id, camera);
  return setInterval(() => {
    if (!sheet(id)) return;
    loadLink(id);
    loadHistory(id);
  }, 10000);
}

/** `settings`: the generic device sheet's name / room actions and data (devices.service),
 * so the printer has one sheet and the tile's ⋯ opens the same one. */
export function openPrinterSheet(event: any, device: Device, settings: SheetSettings = {}) {
  const id = device.id;
  const camera = new PrinterCamera(id, () => !!sheet(id));
  let poll: ReturnType<typeof setInterval> | null = null;
  openOverlay({
    template: PrinterView,
    data: sheetData(device, settings),
    actions: { ...(settings.actions || {}), ...FORMAT_ACTIONS, ...jobActions(id), ...fileActions(id) },
    onClose: () => {
      if (poll) clearInterval(poll);
      poll = null;
      camera.unmount();
    },
    startRect: getGlobalPosition(event.target),
    padding: { x: 20, y: 20 },
  });
  // The sheet's DOM exists a frame after open (and the open may first close another
  // overlay): give it a moment before touching it.
  setTimeout(() => {
    poll = startLoading(id, camera);
  }, 400);
}
