/**
 * The Catalina tab (every member's conversations with the house's brain), with the hub and the harness stubbed:
 *   1. the open conversation draws every kind of block, and what the model wrote can never become markup;
 *   2. the owner's alone: a call to the machine that waits shows Permitir / Permitir siempre / Negar, a plate opens
 *      to its call and result, the «Máquina» switch, the files, and the rooms' spoken conversations (read only);
 *   3. a message is sent with its text, and events on the stream are drawn as they arrive;
 *   4. another member has the same tab without any of the owner's things;
 *   5. on a phone the composer is on screen, clear of the bottom bar, and the list is one tap away.
 */
import { test, expect, Page } from "@playwright/test";
import { seedSession, stubBackend } from "./stub";
import { gotoHome, navTab, openMenu } from "./nav";
import * as fx from "./fixtures";

const json = (data: any) => ({ status: 200, contentType: "application/json", body: JSON.stringify(data) });

async function openHarness(page: Page) {
  await gotoHome(page);
  await openMenu(page, "Catalina");
  await page.waitForSelector("#harness .hx-tool.waiting", { timeout: 20_000 });
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.beforeEach(async ({ context, page }) => {
    await seedSession(context, true);
    await stubBackend(page);
  });

  test("draws the conversation: thought, tools, prose, and a call that waits", async ({ page }) => {
    await openHarness(page);
    const t = page.locator("#hx-transcript");
    await expect(t.locator(".hx-user")).toHaveCount(2);
    await expect(t.locator(".hx-think summary")).toHaveText("Lo que pensó");
    await expect(t.locator(".hx-tool")).toHaveCount(4);
    await expect(t.locator(".hx-tool.ok")).toHaveCount(2);
    // A failed call is open, with the error the model also read.
    const failed = t.locator(".hx-tool.err");
    await expect(failed.locator(".hx-tool-status")).toHaveText("no se pudo");
    await expect(failed.locator(".hx-tool-result")).toContainText("ENOENT");
    // Markdown: bold, a table and a code block.
    await expect(t.locator(".hx-md strong").first()).toHaveText("tú");
    await expect(t.locator(".hx-md table td").first()).toHaveText("cocina");
    await expect(t.locator(".hx-md pre.hx-code")).toContainText("curl -s localhost:8088/state");
    // The head: how full the context is, and the session's switches.
    await expect(page.locator(".hx-ctx-label")).toHaveText("5.2k / 8.2k");
    await expect(page.locator(".hx-ctx")).toHaveClass(/warn/);
    await expect(page.locator(".hx-mode .toggle-button.active")).toHaveText("Preguntar");
    await expect(page.locator(".hx-chip", { hasText: "Máquina" })).toHaveClass(/on/);
    // A tool of the house is named in the family's words; a tool of the machine keeps its own name.
    await expect(t.locator(".hx-tool-name")).toHaveText(["Mirar", "read", "bash", "bash"]);
    // Nothing on the screen names the model.
    await expect(page.locator("#harness")).not.toContainText("Gemma");
    await expect(page.locator(".hx-list-foot")).toHaveCount(0);
  });

  test("a tool card opens and closes on a click", async ({ page }) => {
    await openHarness(page);
    const card = page.locator(".hx-tool.ok").first();
    await expect(card.locator(".hx-tool-body")).toBeHidden();
    await card.locator(".hx-tool-head").click();
    await expect(card.locator(".hx-tool-result")).toContainText("nobody in view");
    await card.locator(".hx-tool-head").click();
    await expect(card.locator(".hx-tool-body")).toBeHidden();
  });

  test("Permitir, Permitir siempre and Negar send the owner's answer", async ({ page }) => {
    const sent: any[] = [];
    await page.route("**/api/harness/sessions/h-live/approve", (r) => { sent.push(r.request().postDataJSON()); return r.fulfill(json({ ok: true })); });
    await openHarness(page);
    const waiting = page.locator(".hx-tool.waiting");
    await expect(waiting.locator(".hx-tool-status")).toHaveText("espera tu permiso");
    await expect(waiting.locator(".hx-tool-call")).toContainText("systemctl --user restart nlu-listen");
    await expect(waiting.locator(".hx-always")).toHaveText("Permitir siempre bash");
    await waiting.locator(".hx-always").click();
    await waiting.locator(".hx-deny").click();
    await waiting.locator(".hx-allow").click();
    expect(sent).toEqual([
      { id: "t4", allow: true, always: true },
      { id: "t4", allow: false, always: false },
      { id: "t4", allow: true, always: false },
    ]);
  });

  test("a call that names a secret has no Permitir siempre", async ({ page }) => {
    const snap = JSON.parse(JSON.stringify(fx.harnessSnapshots["h-live"]));
    snap.approvals[0].secret = true;
    await page.route("**/api/harness/sessions/h-live/events", (r) => r.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify(snap)}\n\n` }));
    await openHarness(page);
    const waiting = page.locator(".hx-tool.waiting");
    await expect(waiting.locator(".hx-approval-warn")).toContainText("secreto");
    await expect(waiting.locator(".hx-allow")).toBeVisible();
    await expect(waiting.locator(".hx-always")).toHaveCount(0);
  });

  test("a message is sent, and what arrives on the stream is drawn", async ({ page }) => {
    const sent: any[] = [];
    await page.route("**/api/harness/sessions/h-live/prompt", (r) => { sent.push(r.request().postDataJSON()); return r.fulfill(json({ ok: true })); });
    // This stream goes on after its snapshot: the user's message, a tool, an answer in pieces, the end of the run.
    const events = [
      { ...fx.harnessSnapshots["h-live"], approvals: [] },
      { t: "user", text: "y la sala?" },
      { t: "assistant_start" },
      { t: "tool", id: "t9", name: "room_look", args: { room: "sala" } },
      { t: "tool_end", id: "t9", ok: true, text: "sala: nobody in view", ms: 5 },
      { t: "assistant_end", stop: "toolUse", ms: 300, usage: { in: 2000, cached: 1900, out: 12 } },
      { t: "assistant_start" },
      { t: "text", d: "La sala está " },
      { t: "text", d: "**vacía**. <img src=x onerror=alert(1)>" },
      { t: "assistant_end", stop: "stop", ms: 400, usage: { in: 2100, cached: 2000, out: 30 } },
      { t: "idle", aborted: false },
      { t: "state", id: "h-live", answer: "write", user: "u1", talk: null, machine: true, name: null, busy: false, thinking: false, mode: "ask", allowed: [], context: { tokens: 2130, window: 8192, percent: 26 }, queued: 0 },
    ];
    await page.route("**/api/harness/sessions/h-live/events", (r) => r.fulfill({ status: 200, contentType: "text/event-stream", body: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") }));
    await gotoHome(page);
    await openMenu(page, "Catalina");
    const t = page.locator("#hx-transcript");
    await expect(t.locator(".hx-user").last()).toHaveText("y la sala?");
    await expect(t.locator(".hx-md").last().locator("strong")).toHaveText("vacía");
    // What the model wrote is text, never an element.
    await expect(t.locator("img")).toHaveCount(0);
    await expect(t.locator(".hx-md").last()).toContainText("<img src=x onerror=alert(1)>");
    await expect(t.locator(".hx-meta").last()).toContainText("2 llamadas al modelo");
    await expect(page.locator(".hx-ctx-label")).toHaveText("2.1k / 8.2k");
    await expect(page.locator(".hx-stop")).toHaveCount(0);

    await page.locator("#hx-prompt").fill("apaga la luz de la cocina");
    await page.locator("#hx-prompt").press("Enter");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toEqual({ text: "apaga la luz de la cocina", images: [] });
    await expect(page.locator("#hx-prompt")).toHaveValue("");
  });

  test("Archivos lists the harness's own files and opens one in place of the conversation", async ({ page }) => {
    await openHarness(page);
    await page.locator(".hx-left .toggle-button", { hasText: "Archivos" }).click();
    await expect(page.locator(".hx-file-row .hx-row-title")).toHaveText(["harness", "var/harness"]);
    await page.locator(".hx-file-row").nth(0).click();
    await expect(page.locator(".hx-file-row .hx-row-title")).toHaveText(["src", "HOUSE.md", "MACHINE.md"]);
    await expect(page.locator(".hx-crumb")).toHaveText(["archivos", "harness"]);
    // A Markdown file reads as a page; what it holds is never live markup.
    await page.locator(".hx-file-row", { hasText: "HOUSE.md" }).click();
    await expect(page.locator(".hx-filepath")).toHaveText("harness/HOUSE.md");
    await expect(page.locator("#hx-fileview .hx-md strong")).toHaveText("Catalina");
    await expect(page.locator("#hx-fileview .hx-md")).toContainText("<b>not markup</b>");
    await expect(page.locator("#hx-fileview b")).toHaveCount(0);
    await expect(page.locator("#hx-transcript")).toBeHidden();
    await expect(page.locator(".hx-composer:not(.hx-readonly)")).toBeHidden();
    // Code is shown as written.
    await page.locator(".hx-file-row", { hasText: "src" }).click();
    await page.locator(".hx-file-row", { hasText: "tools.ts" }).click();
    await expect(page.locator("#hx-fileview pre.hx-source")).toContainText("<script>alert(1)</script>");
    await expect(page.locator("#hx-fileview script")).toHaveCount(0);
    await page.locator(".hx-crumb", { hasText: "archivos" }).click();
    await expect(page.locator(".hx-file-row .hx-row-title")).toHaveText(["harness", "var/harness"]);
    // Closing the file brings the conversation back as it was.
    await page.locator(".hx-close-file").click();
    await expect(page.locator("#hx-transcript")).toBeVisible();
    await expect(page.locator(".hx-tool.waiting")).toBeVisible();
    await expect(page.locator(".hx-composer:not(.hx-readonly)")).toBeVisible();
  });

  test("a conversation without the machine: the house's tools only, and the switch turns the machine on", async ({ page }) => {
    const made: any[] = [], set: any[] = [];
    await page.route("**/api/harness/sessions", (r) => {
      if (r.request().method() === "GET") return r.fulfill(json({ sessions: fx.harnessSessions }));
      made.push(r.request().postDataJSON());
      return r.fulfill(json({ ...fx.harnessSnapshots["h-house"], id: "h-house" }));
    });
    await page.route("**/api/harness/sessions/h-house/settings", (r) => { set.push(r.request().postDataJSON()); return r.fulfill(json({ ...fx.harnessSnapshots["h-house"], machine: true })); });
    await openHarness(page);
    await expect(page.locator(".hx-row", { hasText: "prende la luz de la cocina" }).locator(".hx-row-tag")).toHaveCount(0);
    await expect(page.locator(".hx-row", { hasText: "Quién está en casa" }).locator(".hx-row-tag")).toHaveText("máquina");
    await page.locator(".hx-row", { hasText: "prende la luz de la cocina" }).click();
    await expect(page.locator(".hx-md").last()).toHaveText("Listo, ya prendí la luz de la cocina.");
    await expect(page.locator("#hx-transcript .hx-tool-name")).toHaveText("Casa");
    const machine = page.locator(".hx-chip", { hasText: "Máquina" });
    await expect(machine).not.toHaveClass(/on/);
    await expect(page.locator(".hx-mode")).toHaveCount(0);
    await expect(page.locator(".hx-chip", { hasText: "Pensar" })).toHaveCount(0);
    await machine.click();
    await expect.poll(() => set.length).toBe(1);
    expect(set[0]).toEqual({ machine: true });
    await expect(page.locator(".hx-mode .toggle-button.active")).toHaveText("Preguntar");
    // The fixture has no empty conversation, so the button makes one. It says nothing about a kind: there is one.
    await page.locator(".hx-new", { hasText: "Nueva conversación" }).click();
    await expect.poll(() => made.length).toBe(1);
    expect(made[0]).toEqual({});
  });

  test("Voz lists what was said in the rooms, and such a conversation is only read", async ({ page }) => {
    await openHarness(page);
    await page.locator(".hx-left .toggle-button", { hasText: "Voz" }).click();
    const row = page.locator(".hx-row", { hasText: "apaga todo" });
    await expect(row.locator(".hx-row-tag")).toHaveText("cocina");
    await expect(page.locator(".hx-new")).toHaveCount(0);
    await row.click();
    await expect(page.locator(".hx-md").last()).toHaveText("Listo, apagué todo en la cocina.");
    await expect(page.locator(".hx-readonly")).toContainText("solo se lee");
    await expect(page.locator("#hx-prompt")).toBeHidden();
    await expect(page.locator(".hx-chip", { hasText: "Máquina" })).toBeHidden();
    // Back to the owner's own conversations.
    await page.locator(".hx-left .toggle-button", { hasText: "Mías" }).click();
    await expect(page.locator(".hx-row")).toHaveCount(3);
  });

  test("another member has the same tab, with their own conversations and none of the owner's things", async ({ context, page }) => {
    const ana = { ...fx.user, id: "u2", username: "ana", displayName: "Ana", owner: false };
    await context.addInitScript((user) => localStorage.setItem("authUser", JSON.stringify(user)), ana);
    await page.route("**/api/auth/me", (r) => r.fulfill(json({ user: ana })));
    const asked: string[] = [];
    page.on("request", (q) => { if (q.url().includes("/api/harness/")) asked.push(new URL(q.url()).pathname + new URL(q.url()).search); });
    await page.route("**/api/harness/sessions", (r) => r.fulfill(json({ sessions: [fx.harnessSessions[1]] })));
    await page.route("**/api/harness/sessions/h-house/events", (r) => r.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ ...fx.harnessSnapshots["h-house"], user: "u2" })}\n\n` }));
    await gotoHome(page);
    await expect(page.locator("#nav-bar .menu-item:not(.nav-refresh) .menu-item-text")).toHaveText(["Casa", "Agenda", "Catalina", "Más"]);
    await openMenu(page, "Catalina");
    await expect(page.locator(".hx-md").last()).toHaveText("Listo, ya prendí la luz de la cocina.");
    await expect(page.locator(".hx-list-title")).toHaveText("Conversaciones");
    await expect(page.locator(".hx-row")).toHaveCount(1);
    await expect(page.locator("#hx-prompt")).toBeVisible();
    // None of the owner's things.
    await expect(page.locator(".hx-left")).toHaveCount(0);
    await expect(page.locator(".hx-chip", { hasText: "Máquina" })).toHaveCount(0);
    await expect(page.locator(".hx-mode")).toHaveCount(0);
    await expect(page.locator(".hx-ctx")).toHaveCount(0);
    // What Catalina did is one line, and it does not open.
    const plate = page.locator("#hx-transcript .hx-tool");
    await expect(plate.locator(".hx-tool-name")).toHaveText("Casa");
    await expect(plate.locator(".hx-tool-status")).toHaveText("listo");
    await plate.locator(".hx-tool-head").click();
    await expect(plate.locator(".hx-tool-body")).toBeHidden();
    expect(asked.filter((u) => /files|voice/.test(u))).toEqual([]);
  });
});

for (const vp of [
  { tag: "small-phone", width: 360, height: 740 },
  { tag: "phone", width: 390, height: 844 },
]) {
  test.describe(vp.tag, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true });

    test.beforeEach(async ({ context, page }) => {
      await seedSession(context, true);
      await stubBackend(page);
      await openHarness(page);
    });

    test("the composer is on screen, clear of the bottom bar, and nothing runs off the side", async ({ page }) => {
      const composer = (await page.locator(".hx-composer:not(.hx-readonly)").boundingBox())!;
      const nav = await page.locator("#nav-bar").boundingBox();
      expect(composer.y + composer.height).toBeLessThanOrEqual(vp.height);
      if (nav && nav.y > vp.height / 2) expect(composer.y + composer.height).toBeLessThanOrEqual(nav.y + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vp.width);
      // The newest block (the call that waits) is in view.
      await expect(page.locator(".hx-allow")).toBeInViewport();
    });

    test("back shows the conversations; picking one opens it", async ({ page }) => {
      await page.locator(".hx-back").click();
      await expect(page.locator(".hx-list")).toBeVisible();
      await expect(page.locator(".hx-main")).toBeHidden();
      await page.locator(".hx-row", { hasText: "kitchen light rule" }).click();
      await expect(page.locator(".hx-main")).toBeVisible();
      await expect(page.locator(".hx-compact summary")).toContainText("9,410 tokens");
      await expect(page.locator(".hx-mode .toggle-button.active")).toHaveText("Auto");
      await expect(page.locator(".hx-compact summary")).toContainText("Lo anterior se resumió");
    });
  });
}
