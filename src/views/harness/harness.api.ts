import { server } from "../../utils/server-handler";
import { authHeaders, getToken } from "../../utils/auth";

/**
 * Catalina over the hub (`/harness/*`, any signed-in member): the house's brain (repo `harness/`), typed to.
 * Each member has their own conversations. Plain requests for what the member does, one long-lived event stream
 * per open conversation. What is the owner's alone (the machine switch, the files, the rooms' spoken
 * conversations) the harness refuses to everyone else.
 */

export type ToolItem = { k: "tool"; id: string; name: string; args: any; done: boolean; ok?: boolean; text?: string; ms?: number };
export type Item =
  | { k: "user"; text: string; images?: number }
  | { k: "text"; text: string; live?: boolean }
  | { k: "think"; text: string; live?: boolean }
  | ToolItem
  | { k: "note"; kind: string; text: string }
  | { k: "compact"; text?: string; tokensBefore?: number };

export type Approval = { id: string; name: string; args: any; secret?: boolean; git?: boolean };
export type FileEntry = { name: string; path: string; dir: boolean; size: number; modified: string };
export type FileContent = { path: string; size: number; binary: boolean; text: string; truncated: boolean };
export type SessionState = {
  id: string;
  /** The member this typed conversation belongs to; null for a room's spoken conversation (the owner reads those). */
  user: string | null;
  /** The room a spoken conversation happened in. */
  talk?: string | null;
  /** The machine's tools are switched on (owner only). */
  machine?: boolean;
  name: string | null;
  busy: boolean;
  thinking: boolean;
  mode: "ask" | "auto";
  allowed: string[];
  context: { tokens: number | null; window: number; percent: number | null };
  queued: number;
};
export type Snapshot = SessionState & { items: Item[]; approvals: Approval[] };
export type SessionRow = { id: string; machine?: boolean; talk?: string | null; title: string; modified: string; messages: number; busy: boolean };
export type Info = { images: boolean; modelServer: boolean };
export type StreamEvent = { t: string; [k: string]: any };

const base = () => server + "harness/";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(base() + path, { method, headers: authHeaders(), body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    // The service's own text is English; the family reads Spanish (COPY.md).
    console.warn("harness:", res.status, err?.error);
    throw new Error(res.status === 502 ? "Catalina no está disponible ahora." : "Catalina no pudo con eso. Intenta de nuevo.");
  }
  return res.json();
}

export const HarnessApi = {
  info: () => call<Info>("GET", "info"),
  /** The member's own conversations; `voice` (owner only): the rooms' spoken ones instead. */
  list: async (voice = false) => (await call<{ sessions: SessionRow[] }>("GET", `sessions${voice ? "?voice=1" : ""}`)).sessions,
  create: () => call<Snapshot>("POST", "sessions", {}),
  /** Owner only. The harness's own files (its code and instructions, and what it keeps), read only. "" lists the two roots. */
  files: (path: string) => call<{ path: string; entries: FileEntry[] }>("GET", `files?path=${encodeURIComponent(path)}`),
  file: (path: string) => call<FileContent>("GET", `file?path=${encodeURIComponent(path)}`),
  remove: (id: string) => call<{ ok: boolean }>("DELETE", `sessions/${id}`),
  prompt: (id: string, text: string, images: { data: string; mimeType: string }[] = []) => call<{ ok: boolean }>("POST", `sessions/${id}/prompt`, { text, images }),
  /** Typing to the house has begun: the model reads the house now, so the sentence finds it ready. */
  warm: (id: string) => call<{ ok: boolean }>("POST", `sessions/${id}/warm`),
  abort: (id: string) => call<{ ok: boolean }>("POST", `sessions/${id}/abort`),
  compact: (id: string) => call<{ ok: boolean }>("POST", `sessions/${id}/compact`),
  approve: (id: string, callId: string, allow: boolean, always = false) => call<{ ok: boolean }>("POST", `sessions/${id}/approve`, { id: callId, allow, always }),
  /** Owner only, except `name`. */
  settings: (id: string, change: { machine?: boolean; mode?: "ask" | "auto"; thinking?: boolean; name?: string; forget?: string }) => call<SessionState>("POST", `sessions/${id}/settings`, change),
};

/**
 * One conversation's events. The login is a bearer token, which EventSource cannot send, so this reads the stream
 * with fetch. The first event of every connection is a full snapshot, so a dropped stream is simply opened again.
 */
export function openStream(id: string, onEvent: (e: StreamEvent) => void, onStatus: (live: boolean) => void): () => void {
  let closed = false;
  let ctl = new AbortController();
  let wait = 500;

  const run = async () => {
    while (!closed) {
      try {
        ctl = new AbortController();
        const token = getToken();
        const res = await fetch(base() + `sessions/${id}/events`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: ctl.signal });
        if (res.status === 404 || res.status === 401 || res.status === 403) return onStatus(false);
        if (!res.ok || !res.body) throw new Error(String(res.status));
        onStatus(true);
        wait = 500;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
            const line = buf.slice(0, i);
            if (line.startsWith("data: ")) {
              try { onEvent(JSON.parse(line.slice(6))); } catch (e) { console.warn("harness event failed:", e); }
            }
          }
        }
      } catch {
        /* dropped, or closed by us: fall through */
      }
      if (closed) return;
      onStatus(false);
      await new Promise((r) => setTimeout(r, wait));
      wait = Math.min(wait * 2, 8000);
    }
  };
  void run();
  return () => {
    closed = true;
    ctl.abort();
  };
}
