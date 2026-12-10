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
  await page.route("**/socket.io/**", (route) => route.abort());
  // MJPEG live views (vision-service /vision/stream/*) — abort, never buffer
  await page.route("**/vision/stream/**", (route) => route.abort());

  // generic service catch-alls (low priority)
  await page.route("**/api/**", (route) => route.fulfill(json({ success: true })));
  await page.route("**/memory/**", (route) => route.fulfill(json({ ok: true, candidates: [] })));
  await page.route("**/tts/**", (route) => route.fulfill({ status: 200, contentType: "audio/wav", body: "" }));
  await page.route("**/voice/**", (route) => route.fulfill(json({ text: "" })));
  await page.route("**/speaker/**", (route) => route.fulfill(json({ ok: true })));

  // specific GETs (high priority — registered last)
  await page.route("**/api/auth/me", (route) => route.fulfill(json({ user: fx.user })));
  await page.route("**/api/auth/users", (route) => route.fulfill(json({ users: fx.households })));
  // Guest registry (Settings → Guests): an in-memory store so add / relation / treatment round-trip.
  const guests: any[] = [
    { id: "lupita", name: "Lupita", aliases: ["Doña Lupe"], treatment: "usted", notes: "", relations: [{ memberId: "u1", memberName: "David", relation: "mamá" }], createdAt: "", updatedAt: "" },
  ];
  await page.route("**/api/guests**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const parts = url.pathname.split("/").filter(Boolean); // api, guests, :id?, relations?, :memberId?
    const id = parts[2] ? decodeURIComponent(parts[2]) : undefined;
    const body = req.method() === "GET" || req.method() === "DELETE" ? {} : (req.postDataJSON() ?? {});
    const find = (gid: string) => guests.find((guest) => guest.id === gid);
    const member = (mid: string) => fx.households.find((user) => user.id === mid);
    if (req.method() === "GET") return route.fulfill(json({ ok: true, guests }));
    if (req.method() === "POST" && !id) {
      const guest = { id: String(body.name).toLowerCase(), name: body.name, aliases: body.aliases ?? [], treatment: body.treatment ?? "", notes: "", createdAt: "", updatedAt: "",
        relations: (body.relations ?? []).map((relation: any) => ({ memberId: relation.memberId, memberName: member(relation.memberId)?.displayName ?? relation.memberId, relation: relation.relation })) };
      guests.push(guest);
      return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ ok: true, guest: guest }) });
    }
    const guest = find(id);
    if (!guest) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ ok: false, error: "not found" }) });
    if (req.method() === "PATCH") { Object.assign(guest, { treatment: body.treatment ?? guest.treatment, name: body.name ?? guest.name }); return route.fulfill(json({ ok: true, guest: guest })); }
    if (req.method() === "DELETE" && parts[3] === "relations") { guest.relations = guest.relations.filter((relation: any) => relation.memberId !== parts[4]); return route.fulfill(json({ ok: true, guest: guest })); }
    if (req.method() === "DELETE") { guests.splice(guests.indexOf(guest), 1); return route.fulfill(json({ ok: true })); }
    if (req.method() === "PUT" && parts[3] === "relations") {
      guest.relations = [...guest.relations.filter((relation: any) => relation.memberId !== parts[4]), { memberId: parts[4], memberName: member(parts[4])?.displayName ?? parts[4], relation: body.relation }];
      return route.fulfill(json({ ok: true, guest: guest }));
    }
    return route.fulfill(json({ ok: true }));
  });
  await page.route("**/api/get-devices", (route) => route.fulfill(json(fx.devices)));
  await page.route("**/api/get-sensors", (route) => route.fulfill(json(fx.sensors)));
  await page.route("**/api/get-effects-dynamic", (route) => route.fulfill(json(fx.effects)));
  await page.route("**/api/get-effects", (route) => route.fulfill(json(fx.effects)));
  await page.route("**/api/get-zones", (route) => route.fulfill(json(fx.zones)));
  // Hub agenda (LOCAL_AGENDA): reads answer the fixture; writes echo ok (asserted by agenda.spec).
  await page.route("**/api/agenda**", (route) =>
    route.request().method() === "GET"
      ? route.fulfill(json({ ok: true, items: fx.agendaItems }))
      : route.fulfill(json({ ok: true, item: { id: "new", kind: "event" } })));
  // Hub lists: reads answer two lists; writes echo ok.
  await page.route("**/api/lists**", (route) =>
    route.request().method() === "GET"
      ? route.fulfill(json({ ok: true, lists: [
          { id: "super", name: "súper", items: [{ id: 1, text: "leche" }, { id: 2, text: "huevo" }, { id: 3, text: "tortillas de harina" }] },
          { id: "mandado", name: "mandado", items: [{ id: 4, text: "una báscula" }] },
          { id: "ferreteria", name: "ferretería", items: [] }] }))
      : route.fulfill(json({ ok: true })));
  // The members' cards (nlu/profiles.py through the hub): one with something noted, one with nothing yet; a forget echoes ok.
  await page.route("**/api/profiles**", (route) =>
    route.request().method() === "GET"
      ? route.fulfill(json({ need: 3, profiles: [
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
      : route.fulfill(json({ ok: true })));
  await page.route("**/speaker/health", (route) => route.fulfill(json({ ok: true })));
  await page.route("**/speaker/profiles", (route) => route.fulfill(json(fx.profiles)));
  await page.route("**/memory/candidates", (route) => route.fulfill(json(fx.candidates)));
  // vision-service world-model poll + camera controls (hub /camera/:id proxy).
  await page.route("**/vision/occupancy", (route) => route.fulfill(json(fx.visionOccupancy)));
  await page.route("**/vision/health", (route) => route.fulfill(json({ ok: true })));
  await page.route("**/api/camera/*/controls", (route) => {
    const id = decodeURIComponent(route.request().url().split("/camera/")[1].split("/")[0]);
    const ctl = fx.cameraControls[id];
    return ctl ? route.fulfill(json(ctl)) : route.fulfill(json({ cam_id: id, onvif: null, reachable: false }));
  });
  await page.route("**/api/camera/**/ptz/**", (route) => route.fulfill(json({ ok: true, zone: "entrance", ttl_s: 0.4 })));
  await page.route("**/api/camera/**/imaging", (route) => route.fulfill(json({ ok: true, zone: "entrance", imaging: { brightness: 60, saturation: 50, contrast: 50, sharpness: 50 } })));

  // Catalina's tab: its info, the conversations (the owner's «Voz» pane asks with ?voice=1), and each conversation's event stream, which opens
  // with a full snapshot. The stream then stays open with nothing more to say, as it does between turns.
  await page.route("**/api/harness/info", (route) => route.fulfill(json(fx.harnessInfo)));
  await page.route("**/api/harness/sessions", (route) =>
    route.request().method() === "GET" ? route.fulfill(json({ sessions: fx.harnessSessions })) : route.fulfill(json({ ...fx.harnessSnapshots["h-old"], id: "h-new", items: [] })));
  await page.route("**/api/harness/sessions?voice=1", (route) => route.fulfill(json({ sessions: fx.harnessVoice })));
  await page.route("**/api/harness/files?*", (route) => {
    const out = fx.harnessFiles[new URL(route.request().url()).searchParams.get("path") || ""];
    return out ? route.fulfill(json(out)) : route.fulfill({ status: 404, contentType: "application/json", body: '{"error":"no such folder"}' });
  });
  await page.route("**/api/harness/file?*", (route) => {
    const out = fx.harnessFileText[new URL(route.request().url()).searchParams.get("path") || ""];
    return out ? route.fulfill(json(out)) : route.fulfill({ status: 404, contentType: "application/json", body: '{"error":"no such file"}' });
  });
  await page.route("**/api/harness/sessions/*/events", (route) => {
    const id = route.request().url().split("/sessions/")[1].split("/")[0];
    const snap = fx.harnessSnapshots[id];
    if (!snap) return route.fulfill({ status: 404, contentType: "application/json", body: '{"error":"no such conversation"}' });
    return route.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify(snap)}\n\n` });
  });
}
