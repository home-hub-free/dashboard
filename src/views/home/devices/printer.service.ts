// How a 3D printer's state, jobs and files read on the tile and in its sheet (printer-sheet.ts).
//
// The sheet (tile tap on a `printer` device): live camera, the running job with its
// controls, temperatures, the G-code library, and history.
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
export function shortName(file: unknown): string {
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

export type FileRow = { name: string; title: string; meta: string; warning: string };

export function fileRow(file: any): FileRow {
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

export type HistoryRow = { key: string; title: string; meta: string; ok: boolean };

export function historyRow(job: any, index: number): HistoryRow {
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
