import { server, authedFetch, getEndPointData } from "./base";

// ── 3D printer node (hub /printer/:id — server/src/routes/printer-routes.ts) ──
// Reads are open; every action goes through the hub's login check (authedFetch),
// which forwards it to the node with the node token and logs who asked.

/** GET /printer/:id/<path> (status, files, history?limit=n, camera). */
export function printerGet(id: string, path: string) {
  return getEndPointData(`printer/${encodeURIComponent(id)}/${path}`);
}

type PrinterResult = { ok: boolean; error?: string };

async function printerResult(res: Response): Promise<PrinterResult> {
  if (res.ok) return { ok: true };
  let error = "";
  try {
    error = String((await res.json())?.error || "");
  } catch {
    /* no JSON body */
  }
  return { ok: false, error };
}

/** POST /printer/:id/<action> — print {file} · pause · resume · cancel · clear-fault. */
export async function printerAction(id: string, action: string, body: Record<string, unknown> = {}): Promise<PrinterResult> {
  try {
    const res = await authedFetch(`${server}printer/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    return printerResult(res);
  } catch {
    return { ok: false };
  }
}

/** Upload a G-code file to the node's library; the body is the file itself. */
export async function printerUpload(id: string, file: File): Promise<PrinterResult> {
  try {
    const res = await authedFetch(
      `${server}printer/${encodeURIComponent(id)}/files?name=${encodeURIComponent(file.name)}`,
      { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } },
    );
    return printerResult(res);
  } catch {
    return { ok: false };
  }
}

export async function printerDeleteFile(id: string, name: string): Promise<PrinterResult> {
  try {
    const res = await authedFetch(`${server}printer/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
    return printerResult(res);
  } catch {
    return { ok: false };
  }
}

/** The printer camera through the hub: a live MJPEG stream or one JPEG. */
export function printerCamUrl(id: string, kind: "stream" | "snapshot"): string {
  return `${server}printer/${encodeURIComponent(id)}/camera/${kind}`;
}
