import { BrowserContext, Page } from "@playwright/test";
import * as fx from "./fixtures";

const json = (data: any) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(data),
});

/**
 * Make the SPA boot fully offline: seed a fake session so the login gate passes,
 * then intercept every backend call (hub /api, /memory, /speaker, /tts,
 * /voice) with fixtures, and abort the realtime sockets (the UI renders from the
 * initial REST sync without them). Generic catch-alls are registered first so the
 * specific GET handlers registered after take precedence (last route wins).
 */
export async function seedSession(context: BrowserContext, authed = true) {
  await context.addInitScript(
    ({ user, authed }) => {
      if (authed) {
        localStorage.setItem("authToken", JSON.stringify("pw-token"));
        localStorage.setItem("authUser", JSON.stringify(user));
      } else {
        localStorage.removeItem("authToken");
        localStorage.removeItem("authUser");
      }
      localStorage.setItem("activeMenuItemId", JSON.stringify("home"));
    },
    { user: fx.user, authed },
  );
}

export async function stubBackend(page: Page) {
  // realtime transports — abort so connections fail fast and quietly
  await page.route("**/socket.io/**", (r) => r.abort());
  // MJPEG live views (vision-service /vision/stream/*) — abort, never buffer
  await page.route("**/vision/stream/**", (r) => r.abort());

  // generic service catch-alls (low priority)
  await page.route("**/api/**", (r) => r.fulfill(json({ success: true })));
  await page.route("**/memory/**", (r) => r.fulfill(json({ ok: true, candidates: [] })));
  await page.route("**/tts/**", (r) => r.fulfill({ status: 200, contentType: "audio/wav", body: "" }));
  await page.route("**/voice/**", (r) => r.fulfill(json({ text: "" })));
  await page.route("**/speaker/**", (r) => r.fulfill(json({ ok: true })));

  // specific GETs (high priority — registered last)
  await page.route("**/api/auth/me", (r) => r.fulfill(json({ user: fx.user })));
  await page.route("**/api/auth/users", (r) => r.fulfill(json({ users: fx.households })));
  // Guest registry (Settings → Guests): an in-memory store so add / relation / treatment round-trip.
  const guests: any[] = [
    { id: "lupita", name: "Lupita", aliases: ["Doña Lupe"], treatment: "usted", notes: "", relations: [{ memberId: "u1", memberName: "David", relation: "mamá" }], createdAt: "", updatedAt: "" },
  ];
  await page.route("**/api/guests**", (r) => {
    const req = r.request();
    const url = new URL(req.url());
    const parts = url.pathname.split("/").filter(Boolean); // api, guests, :id?, relations?, :memberId?
    const id = parts[2] ? decodeURIComponent(parts[2]) : undefined;
    const body = req.method() === "GET" || req.method() === "DELETE" ? {} : (req.postDataJSON() ?? {});
    const find = (gid: string) => guests.find((g) => g.id === gid);
    const member = (mid: string) => fx.households.find((u) => u.id === mid);
    if (req.method() === "GET") return r.fulfill(json({ ok: true, guests }));
    if (req.method() === "POST" && !id) {
      const g = { id: String(body.name).toLowerCase(), name: body.name, aliases: body.aliases ?? [], treatment: body.treatment ?? "", notes: "", createdAt: "", updatedAt: "",
        relations: (body.relations ?? []).map((x: any) => ({ memberId: x.memberId, memberName: member(x.memberId)?.displayName ?? x.memberId, relation: x.relation })) };
      guests.push(g);
      return r.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ ok: true, guest: g }) });
    }
    const g = find(id);
    if (!g) return r.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ ok: false, error: "not found" }) });
    if (req.method() === "PATCH") { Object.assign(g, { treatment: body.treatment ?? g.treatment, name: body.name ?? g.name }); return r.fulfill(json({ ok: true, guest: g })); }
    if (req.method() === "DELETE" && parts[3] === "relations") { g.relations = g.relations.filter((x: any) => x.memberId !== parts[4]); return r.fulfill(json({ ok: true, guest: g })); }
    if (req.method() === "DELETE") { guests.splice(guests.indexOf(g), 1); return r.fulfill(json({ ok: true })); }
    if (req.method() === "PUT" && parts[3] === "relations") {
      g.relations = [...g.relations.filter((x: any) => x.memberId !== parts[4]), { memberId: parts[4], memberName: member(parts[4])?.displayName ?? parts[4], relation: body.relation }];
      return r.fulfill(json({ ok: true, guest: g }));
    }
    return r.fulfill(json({ ok: true }));
  });
  await page.route("**/api/get-devices", (r) => r.fulfill(json(fx.devices)));
  await page.route("**/api/get-sensors", (r) => r.fulfill(json(fx.sensors)));
  await page.route("**/api/get-effects-dynamic", (r) => r.fulfill(json(fx.effects)));
  await page.route("**/api/get-effects", (r) => r.fulfill(json(fx.effects)));
  await page.route("**/api/get-zones", (r) => r.fulfill(json(fx.zones)));
  // Hub agenda (LOCAL_AGENDA): reads answer the fixture; writes echo ok (asserted by agenda.spec).
  await page.route("**/api/agenda**", (r) =>
    r.request().method() === "GET"
      ? r.fulfill(json({ ok: true, items: fx.agendaItems }))
      : r.fulfill(json({ ok: true, item: { id: "new", kind: "event" } })));
  // Hub lists: reads answer two lists; writes echo ok.
  await page.route("**/api/lists**", (r) =>
    r.request().method() === "GET"
      ? r.fulfill(json({ ok: true, lists: [
          { id: "super", name: "súper", items: [{ id: 1, text: "leche" }, { id: 2, text: "huevo" }, { id: 3, text: "tortillas de harina" }] },
          { id: "mandado", name: "mandado", items: [{ id: 4, text: "una báscula" }] },
          { id: "ferreteria", name: "ferretería", items: [] }] }))
      : r.fulfill(json({ ok: true })));
  // The members' cards (nlu/profiles.py through the hub): one with something noted, one with nothing yet; a forget echoes ok.
  await page.route("**/api/profiles**", (r) =>
    r.request().method() === "GET"
      ? r.fulfill(json({ need: 3, profiles: [
          { id: "david", name: "David", talks: 14, said: 31, spoken: 11, typed: 3, words: 5, since: 1796000000, last: 1796250000, hours: { mañana: 3, tarde: 9, noche: 2, madrugada: 0 },
            lines: { si: 1, no_ahora: 2 },
            ways: [
              { key: "respuesta", side: "corta", why: "dicho", count: { corta: 2, completa: 1 }, seen: [
                { id: 1, ts: 1796240000, side: "corta", said: true, note: "David pidió que de ahora en adelante le conteste con un listo." },
                { id: 2, ts: 1796150000, side: "completa", said: false, note: "David preguntó qué fue lo que apagó después de un listo." }] },
              { key: "confirmar", side: null, why: null, count: { directo: 2 }, seen: [
                { id: 3, ts: 1796200000, side: "directo", said: false, note: "A David le molestó que le pidiera confirmar para borrar una lista." }] },
              { key: "detalle", side: null, why: null, count: {}, seen: [] }],
            names: [{ id: 1, dice: "la lámpara grande", es: "luz de la sala", n: 2 }, { id: 2, dice: "el portón", es: "puerta de la cochera", n: 1 }] },
          { id: "ana", name: "Ana", talks: 0, said: 0, spoken: 0, typed: 0, words: null, since: null, last: null, hours: { mañana: 0, tarde: 0, noche: 0, madrugada: 0 }, lines: {},
            ways: [{ key: "respuesta", side: null, why: null, count: {}, seen: [] }, { key: "confirmar", side: null, why: null, count: {}, seen: [] }, { key: "detalle", side: null, why: null, count: {}, seen: [] }], names: [] }] }))
      : r.fulfill(json({ ok: true })));
  await page.route("**/speaker/health", (r) => r.fulfill(json({ ok: true })));
  await page.route("**/speaker/profiles", (r) => r.fulfill(json(fx.profiles)));
  await page.route("**/memory/candidates", (r) => r.fulfill(json(fx.candidates)));
  // vision-service world-model poll + camera controls (hub /camera/:id proxy).
  await page.route("**/vision/occupancy", (r) => r.fulfill(json(fx.visionOccupancy)));
  await page.route("**/vision/health", (r) => r.fulfill(json({ ok: true })));
  await page.route("**/api/camera/*/controls", (r) => {
    const id = decodeURIComponent(r.request().url().split("/camera/")[1].split("/")[0]);
    const ctl = fx.cameraControls[id];
    return ctl ? r.fulfill(json(ctl)) : r.fulfill(json({ cam_id: id, onvif: null, reachable: false }));
  });
  await page.route("**/api/camera/**/ptz/**", (r) => r.fulfill(json({ ok: true, zone: "entrance", ttl_s: 0.4 })));
  await page.route("**/api/camera/**/imaging", (r) => r.fulfill(json({ ok: true, zone: "entrance", imaging: { brightness: 60, saturation: 50, contrast: 50, sharpness: 50 } })));

  // Catalina's tab: its info, the conversations (the owner's «Voz» pane asks with ?voice=1), and each conversation's event stream, which opens
  // with a full snapshot. The stream then stays open with nothing more to say, as it does between turns.
  await page.route("**/api/harness/info", (r) => r.fulfill(json(fx.harnessInfo)));
  await page.route("**/api/harness/sessions", (r) =>
    r.request().method() === "GET" ? r.fulfill(json({ sessions: fx.harnessSessions })) : r.fulfill(json({ ...fx.harnessSnapshots["h-old"], id: "h-new", items: [] })));
  await page.route("**/api/harness/sessions?voice=1", (r) => r.fulfill(json({ sessions: fx.harnessVoice })));
  await page.route("**/api/harness/files?*", (r) => {
    const out = fx.harnessFiles[new URL(r.request().url()).searchParams.get("path") || ""];
    return out ? r.fulfill(json(out)) : r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"no such folder"}' });
  });
  await page.route("**/api/harness/file?*", (r) => {
    const out = fx.harnessFileText[new URL(r.request().url()).searchParams.get("path") || ""];
    return out ? r.fulfill(json(out)) : r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"no such file"}' });
  });
  await page.route("**/api/harness/sessions/*/events", (r) => {
    const id = r.request().url().split("/sessions/")[1].split("/")[0];
    const snap = fx.harnessSnapshots[id];
    if (!snap) return r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"no such conversation"}' });
    return r.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify(snap)}\n\n` });
  });
}
