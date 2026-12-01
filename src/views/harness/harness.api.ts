import { server } from "../../utils/server-handler";
import { authHeaders, getToken } from "../../utils/auth";

/**
 * The agent harness over the hub (`/harness/*`, owner only): Pi running on the house's Gemma with tools
 * (repo `harness/`). Plain requests for what the owner does, one long-lived event stream per open conversation.
 */

export type ToolItem = { k: "tool"; id: string; name: string; args: any; done: boolean; ok?: boolean; text?: string; ms?: number };
export type Item =
  | { k: "user"; text: string; images?: number }
  | { k: "text"; text: string; live?: boolean }
  | { k: "think"; text: string; live?: boolean }
  | ToolItem
  | { k: "note"; kind: string; text: string }
  | { k: "compact"; text?: string; tokensBefore?: number };

export type Approval = { id: string; name: string; args: any; secret?: boolean };
export type Profile = "owner" | "house";
/** How a conversation answers: write = for the screen (Markdown); speak = one or two sentences a voice can say, as the house answers out loud. */
export type Answer = "speak" | "write";
export type FileEntry = { name: string; path: string; dir: boolean; size: number; modified: string };
export type FileContent = { path: string; size: number; binary: boolean; text: string; truncated: boolean };
export type SessionState = {
  id: string;
  /** owner: every tool, asks before a change. house: Gemma in Catalina's place, house tools only, acts at once. */
  profile?: Profile;
  answer?: Answer;
  name: string | null;
  busy: boolean;
  thinking: boolean;
  mode: "ask" | "auto";
  allowed: string[];
  context: { tokens: number | null; window: number; percent: number | null };
  queued: number;
};
export type Snapshot = SessionState & { items: Item[]; approvals: Approval[]; tools?: { name: string; description: string; asks: boolean }[] };
export type SessionRow = { id: string; profile?: Profile; title: string; modified: string; messages: number; busy: boolean };
export type Info = { model: string; contextWindow: number; maxTokens: number; slot: number; images: boolean; modelServer: boolean };
export type StreamEvent = { t: string; [k: string]: any };

const base = () => server + "harness/";

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(base() + path, { method, headers: authHeaders(), body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(res.status === 502 ? "The harness service is not running." : err?.error || `harness ${res.status}`);
  }
  return res.json();
}

export const HarnessApi = {
  info: () => call<Info>("GET", "info"),
  list: async () => (await call<{ sessions: SessionRow[] }>("GET", "sessions")).sessions,
  create: (profile: Profile = "owner", answer: Answer = "write") => call<Snapshot>("POST", "sessions", { profile, answer }),
  /** The harness's own files (its code and instructions, and what it keeps), read only. "" lists the two roots. */
  files: (path: string) => call<{ path: string; entries: FileEntry[] }>("GET", `files?path=${encodeURIComponent(path)}`),
  file: (path: string) => call<FileContent>("GET", `file?path=${encodeURIComponent(path)}`),
  remove: (id: string) => call<{ ok: boolean }>("DELETE", `sessions/${id}`),
  prompt: (id: string, text: string, images: { data: string; mimeType: string }[] = []) => call<{ ok: boolean }>("POST", `sessions/${id}/prompt`, { text, images }),
  /** Typing to the house has begun: the model reads the house now, so the sentence finds it ready. */
  warm: (id: string) => call<{ ok: boolean }>("POST", `sessions/${id}/warm`),
  abort: (id: string) => call<{ ok: boolean }>("POST", `sessions/${id}/abort`),
  compact: (id: string) => call<{ ok: boolean }>("POST", `sessions/${id}/compact`),
  approve: (id: string, callId: string, allow: boolean, always = false) => call<{ ok: boolean }>("POST", `sessions/${id}/approve`, { id: callId, allow, always }),
  settings: (id: string, change: { mode?: "ask" | "auto"; thinking?: boolean; name?: string; forget?: string; answer?: Answer }) => call<SessionState>("POST", `sessions/${id}/settings`, change),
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
