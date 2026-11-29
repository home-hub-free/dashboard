import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";
import { seedSession, stubBackend } from "./stub";
import { expectOverlayScrollSane } from "./scroll-checks";
import * as fx from "./fixtures";

// Permanent regression coverage for the effect-creation E2E repair
// (docs/plans/EFFECT_CREATION_REPAIR.md). Phases 1-4 fixed the feedback/failure paths of the
// OLD two-fork flow ("Add automation" / "Advanced rule" — new-automation-overlay.html /
// multi-arm-overlay.html); Phase 5 REPLACED that flow outright with ONE progressive-disclosure
// overlay (#create-automation, create-automation.ts) per D1 — this file is rewritten against
// the new selectors, but every Phase 1/3 behavior it protects (visible feedback, optimistic
// close, unwedgeable overlays, one-POST-per-save, duplicate pre-check + 409) is preserved
// verbatim, plus the new Phase-5 capabilities (time-trigger creation, D4 target filtering/
// disambiguation, D8 staged-arm editing, the wrapped-guard round-trip).
//   B1 — toasts rendered UNDER the overlay modal (invisible feedback)
//   B2 — an unprotected save→reload→close chain: any rejection left the modal
//        open with zero feedback while the rule was already saved
//   B3 — a stuck-visible overlay made openOverlay() silently no-op app-wide
//   B5 — the old simple flow had NO Save button for a time trigger at all

const json = (data: any) => ({ status: 200, contentType: "application/json", body: JSON.stringify(data) });

// ── Real hub data shapes (ported from the audit's zz-freeze-repro2.spec.ts) ────────────────
// Cameras stay in the device roster — the target list must filter them out itself (D4), not
// rely on the fixture omitting them. "Cocina" is deliberately ambiguous three ways: a camera
// (excluded from targets entirely) and TWO actuatable devices (a dimmable light and a plain
// light, same zone) — the only way anything is left to disambiguate is D4's category suffix.
const realDevices = [
  { id: "5187202", name: "Lampara", value: false, type: "boolean", deviceCategory: "light", manual: false, operationalRanges: [], zone: "sala", channels: [{ key: "power", role: "actuator", kind: "boolean", writable: true }], channelAware: false },
  { id: "mc200", name: "Entrada principal", value: null, type: "value", deviceCategory: "camera", manual: false, operationalRanges: [], zone: "entrada" },
  { id: "c110-45da", name: "Sala", value: null, type: "value", deviceCategory: "camera", manual: false, operationalRanges: [], zone: "sala" },
  { id: "c110-6946", name: "Cocina", value: null, type: "value", deviceCategory: "camera", manual: false, operationalRanges: [], zone: "cocina" },
  { id: "10260975", name: "Aire oficina", value: { fan: false, water: false, target: 24, "room-temp": 26, "unit-temp": 19 }, type: "value", deviceCategory: "evap-cooler", manual: false, operationalRanges: [], zone: "oficina" },
  { id: "10039254", name: "Cocina", value: 0, type: "value", deviceCategory: "dimmable-light", manual: false, operationalRanges: [], zone: "cocina" },
  { id: "cocina-light", name: "Cocina", value: false, type: "boolean", deviceCategory: "light", manual: false, operationalRanges: [], zone: "cocina" },
];
const realSensors = [
  { id: "10192655", type: "boolean", name: "Cocina", value: true, sensorType: "presence", ip: "192.168.1.252", zone: "cocina" },
  { id: "14360666", type: "boolean", name: "Comedor", value: false, sensorType: "presence", ip: "192.168.1.248", zone: "comedor" },
  { id: "9675492", type: "boolean", name: "Sala", value: true, sensorType: "presence", ip: "192.168.1.247", zone: "sala" },
];
const realEffects = [
  { id: 160, enabled: true, trigger: { source: "sensor", nodeId: "10192655", channel: "presence" }, arms: [{ when: [{ kind: "time", op: "between", from: "07:00", to: "11:00" }], set: { nodeId: "10039254", channel: "brightness", value: 50 } }] },
];

test.describe("automation creation — real hub data shapes (phone)", () => {
  test.use({ viewport: { width: 393, height: 852 } }); // phone-sized, like the PWA

  test.beforeEach(async ({ context, page }) => {
    await seedSession(context, true);
    // Same stub layering as stub.ts but with the real hub's payloads (kept inline, not in
    // fixtures.ts, so this spec's real-shaped data can't drift from what the audit captured).
    await page.route("**/socket.io/**", (r) => r.abort());
    await page.route("**/vision/**", (r) => r.fulfill(json({ ok: true })));
    await page.route("**/memory/**", (r) => r.fulfill(json({ ok: true, candidates: [] })));
    await page.route("**/api/**", (r) => r.fulfill(json({ success: true })));
    await page.route("**/api/auth/me", (r) => r.fulfill(json({ user: { id: "u1", username: "david", displayName: "David", prefs: {} } })));
    await page.route("**/api/get-devices", (r) => r.fulfill(json(realDevices)));
    await page.route("**/api/get-sensors", (r) => r.fulfill(json(realSensors)));
    await page.route("**/api/get-effects-dynamic", (r) => r.fulfill(json(realEffects)));
    await page.route("**/api/get-effects", (r) => r.fulfill(json([])));
    await page.route("**/api/get-zones", (r) => r.fulfill(json(["sala", "cocina", "comedor", "oficina", "entrada"])));
  });

  async function openCreateOverlay(page: import("@playwright/test").Page) {
    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    await page.locator(".menu-item", { hasText: "Rutinas" }).first().click();
    await expect(page.locator(".effects-list")).toBeVisible();
    await page.locator(".effects-actions .add-range-btn", { hasText: "Agregar rutina" }).click();
    const ov = page.locator("#create-automation");
    await expect(ov).toBeVisible();
    return ov;
  }

  test("multi-arm happy path: presence -> dimmable brightness arms, one POST, modal closes (D7 byte-identical)", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const posts: any[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && /\/api\/set-effect$/.test(r.url())) posts.push(r.postDataJSON());
    });

    const ov = await openCreateOverlay(page);

    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("10192655"); // presence "Cocina"

    // arm 1: dimmable "Cocina" (the light, NOT the camera or the plain light of the same
    // name) -> 50 -> 07:00-11:00
    await ov.locator("#ca-device-select").selectOption("10039254");
    await ov.locator("#ca-setto-input").fill("50");
    await ov.locator(".toggle-button", { hasText: "A cierta hora" }).click(); // guard type
    await ov.locator(".toggle-button", { hasText: /^Entre$/ }).click();
    await page.waitForSelector("#ca-guard-time-mount .tt-input", { timeout: 5000 });
    await ov.locator('#ca-guard-time-mount input[data-kind="from"]').fill("07:00");
    await ov.locator('#ca-guard-time-mount input[data-kind="from"]').dispatchEvent("change");
    await ov.locator('#ca-guard-time-mount input[data-kind="to"]').fill("11:00");
    await ov.locator('#ca-guard-time-mount input[data-kind="to"]').dispatchEvent("change");
    await ov.locator("button", { hasText: "Agregar otra acción" }).click();
    await expect(ov.locator(".ca-arm-row")).toHaveCount(1, { timeout: 5000 });

    // arm 2: SAME device, value 10, no guard (the else/default arm)
    await ov.locator("#ca-device-select").selectOption("10039254");
    await ov.locator("#ca-setto-input").fill("10");
    await ov.locator("button", { hasText: "Agregar otra acción" }).click();
    await expect(ov.locator(".ca-arm-row")).toHaveCount(2, { timeout: 5000 });

    await ov.locator("button.btn-primary", { hasText: "Guardar rutina" }).click();
    await expect(page.locator(".overlay-modal-content")).toBeHidden({ timeout: 5000 });

    expect(errors).toEqual([]);
    expect(posts.length).toBe(1);
    const body = posts[0]?.effect;
    expect(body.trigger).toEqual({ source: "sensor", nodeId: "10192655", channel: "presence" });
    expect(body.arms).toHaveLength(2);
    expect(body.arms[0]).toEqual({ when: [{ kind: "time", op: "between", from: "07:00", to: "11:00" }], set: { nodeId: "10039254", channel: "brightness", value: 50 } });
    expect(body.arms[1]).toEqual({ when: [], set: { nodeId: "10039254", channel: "brightness", value: 10 } });
  });

  test("cameras never appear as targets; duplicate 'Cocina' names disambiguate by category (D4)", async ({ page }) => {
    const ov = await openCreateOverlay(page);
    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("10192655");

    const options = await ov.locator("#ca-device-select option").allTextContents();
    expect(options.some((t) => t.includes("Entrada principal"))).toBe(false); // camera
    expect(options.some((t) => t === "Sala · cuarto sala")).toBe(false); // camera named "Sala" absent…
    expect(options.some((t) => t.includes("Aire oficina"))).toBe(true); // …but the real cooler survives
    expect(options.some((t) => t === "Cocina · cuarto cocina (luz regulable)")).toBe(true);
    expect(options.some((t) => t === "Cocina · cuarto cocina (luz)")).toBe(true);
    expect(options.some((t) => t === "Cocina · cuarto cocina")).toBe(false); // never the bare, ambiguous form
  });

  test("a time-trigger rule is creatable and saveable (kills B5)", async ({ page }) => {
    const posts: any[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && /\/api\/set-effect$/.test(r.url())) posts.push(r.postDataJSON());
    });
    const ov = await openCreateOverlay(page);

    await ov.locator(".toggle-button", { hasText: "Una hora" }).click();
    await page.waitForSelector("#ca-when-time-mount .tt-input", { timeout: 5000 });
    await ov.locator('#ca-when-time-mount input[data-kind="at"]').fill("22:30");
    await ov.locator('#ca-when-time-mount input[data-kind="at"]').dispatchEvent("change");
    await ov.locator("#ca-device-select").selectOption("5187202"); // Lampara
    await ov.locator(".toggle-button", { hasText: "Encender" }).click();

    await ov.locator("button.btn-primary", { hasText: "Guardar rutina" }).click();
    await expect(page.locator(".overlay-modal-content")).toBeHidden({ timeout: 5000 });
    expect(posts.length).toBe(1);
    const body = posts[0]?.effect;
    expect(body.trigger).toEqual({ source: "time", at: "22:30" });
    expect(body.arms).toEqual([{ when: [], set: { nodeId: "5187202", channel: "power", value: true } }]);
  });

  test("a single-arm rule keeps BOTH the sensor predicate AND a configured guard (no silent drop)", async ({ page }) => {
    // A real gap the unified builder had to get right: the "Only when" guard is offered
    // regardless of arm count, so a rule that never goes multi-arm must not have it vanish.
    const posts: any[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && /\/api\/set-effect$/.test(r.url())) posts.push(r.postDataJSON());
    });
    const ov = await openCreateOverlay(page);

    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("10192655");
    await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();
    await ov.locator("#ca-device-select").selectOption("cocina-light");
    await ov.locator(".toggle-button", { hasText: "Encender" }).click();
    await ov.locator(".toggle-button", { hasText: "A cierta hora" }).click();
    await ov.locator(".toggle-button", { hasText: /^Después de$/ }).click();
    await page.waitForSelector("#ca-guard-time-mount .tt-input", { timeout: 5000 });
    await ov.locator('#ca-guard-time-mount input[data-kind="at"]').fill("18:00");
    await ov.locator('#ca-guard-time-mount input[data-kind="at"]').dispatchEvent("change");

    // Never staged via "Add another action" — this stays a single-arm rule.
    await ov.locator("button.btn-primary", { hasText: "Guardar rutina" }).click();
    await expect(page.locator(".overlay-modal-content")).toBeHidden({ timeout: 5000 });
    expect(posts.length).toBe(1);
    const body = posts[0]?.effect;
    expect(body.arms).toHaveLength(1);
    expect(body.arms[0].when).toEqual([
      { kind: "sensor", nodeId: "10192655", channel: "presence", op: "eq", value: true },
      { kind: "time", op: "after", from: "18:00" },
    ]);
  });

  test("a wrapped 'between' guard (22:00 -> 06:00) round-trips through stage/edit unchanged", async ({ page }) => {
    const posts: any[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && /\/api\/set-effect$/.test(r.url())) posts.push(r.postDataJSON());
    });
    const ov = await openCreateOverlay(page);

    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("10192655");
    await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();
    await ov.locator("#ca-device-select").selectOption("5187202");
    await ov.locator(".toggle-button", { hasText: "Encender" }).click();
    await ov.locator(".toggle-button", { hasText: "A cierta hora" }).click();
    await ov.locator(".toggle-button", { hasText: /^Entre$/ }).click();
    await page.waitForSelector("#ca-guard-time-mount .tt-input", { timeout: 5000 });
    await ov.locator('#ca-guard-time-mount input[data-kind="from"]').fill("22:00");
    await ov.locator('#ca-guard-time-mount input[data-kind="from"]').dispatchEvent("change");
    await ov.locator('#ca-guard-time-mount input[data-kind="to"]').fill("06:00");
    await ov.locator('#ca-guard-time-mount input[data-kind="to"]').dispatchEvent("change");

    // The wrap renders as two fill segments (Phase 4 D3) even inside the create flow's mount.
    await expect(ov.locator('#ca-guard-time-mount .tt-fill[data-seg="a"]')).toBeVisible();
    await expect(ov.locator('#ca-guard-time-mount .tt-fill[data-seg="b"]')).toBeVisible();

    await ov.locator("button", { hasText: "Agregar otra acción" }).click();
    await expect(ov.locator(".ca-arm-row")).toHaveCount(1);

    // Tap-to-edit (D8): reload the staged arm and confirm the wrap survives the round-trip.
    await ov.locator(".ca-arm-edit").first().click();
    await expect(ov.locator("button", { hasText: "Guardar acción" })).toBeVisible();
    await expect(ov.locator('#ca-guard-time-mount input[data-kind="from"]')).toHaveValue("22:00");
    await expect(ov.locator('#ca-guard-time-mount input[data-kind="to"]')).toHaveValue("06:00");
    await expect(ov.locator('#ca-guard-time-mount .tt-fill[data-seg="a"]')).toBeVisible();
    await expect(ov.locator('#ca-guard-time-mount .tt-fill[data-seg="b"]')).toBeVisible();
    await ov.locator("button", { hasText: "Guardar acción" }).click();
    await expect(ov.locator(".ca-arm-row")).toHaveCount(1); // replaced in place, not duplicated

    await ov.locator("button.btn-primary", { hasText: "Guardar rutina" }).click();
    await expect(page.locator(".overlay-modal-content")).toBeHidden({ timeout: 5000 });
    expect(posts.length).toBe(1);
    const arm = posts[0]?.effect?.arms[0];
    expect(arm.when).toEqual([{ kind: "time", op: "between", from: "22:00", to: "06:00" }]);
  });

  test("Save stays reachable by scrolling inside the sheet with 3 staged arms (phone)", async ({ page }) => {
    const posts: any[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && /\/api\/set-effect$/.test(r.url())) posts.push(r.postDataJSON());
    });
    const ov = await openCreateOverlay(page);

    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("10192655");
    await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();

    for (const value of [30, 60, 90]) {
      await ov.locator("#ca-device-select").selectOption("10039254");
      await ov.locator("#ca-setto-input").fill(String(value));
      await ov.locator("button", { hasText: "Agregar otra acción" }).click();
    }
    await expect(ov.locator(".ca-arm-row")).toHaveCount(3);

    // Standing scroll-sanity coverage (EFFECT_CREATION_FOLLOWUPS 1.1/1.2): no
    // horizontal overflow, the sheet itself scrolls, and its last control
    // (Save, in DOM order) is reachable + actionable once scrolled to.
    await expectOverlayScrollSane(page);
    const saveBtn = ov.locator("button.btn-primary", { hasText: "Guardar rutina" });
    await expect(saveBtn).toBeInViewport();
    await saveBtn.click();

    await expect(page.locator(".overlay-modal-content")).toBeHidden({ timeout: 5000 });
    expect(posts.length).toBe(1);
    expect(posts[0]?.effect?.arms).toHaveLength(3);
  });
});

test.describe("automation creation — feedback & failure paths", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.beforeEach(async ({ context, page }) => {
    await seedSession(context, true);
    await stubBackend(page);
  });

  async function openCreateOverlay(page: import("@playwright/test").Page) {
    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    await page.locator(".menu-item", { hasText: "Rutinas" }).first().click();
    await page.locator(".effects-actions .add-range-btn", { hasText: "Agregar rutina" }).click();
    const ov = page.locator("#create-automation");
    await expect(ov).toBeVisible();
    return ov;
  }

  test("an 'already staged' toast renders visibly above the open modal (B1 / 1.1, D8)", async ({ page }) => {
    const ov = await openCreateOverlay(page);
    // Standing scroll-sanity coverage on the freshly opened, still-empty
    // builder (desktop viewport) — EFFECT_CREATION_FOLLOWUPS 1.1/1.2.
    await expectOverlayScrollSane(page);
    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption({ index: 1 });
    await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();
    await ov.locator("#ca-device-select").selectOption({ index: 1 });
    await ov.locator(".toggle-button", { hasText: "Encender" }).click();
    await ov.locator("button", { hasText: "Agregar otra acción" }).click();
    await expect(ov.locator(".ca-arm-row")).toHaveCount(1);

    // Re-fill the SAME device/value/guard and try to stage it again — D8 blocks an exact
    // duplicate arm with a toast rather than silently staging (or silently dropping) it.
    await ov.locator("#ca-device-select").selectOption({ index: 1 });
    await ov.locator(".toggle-button", { hasText: "Encender" }).click();
    await ov.locator("button", { hasText: "Agregar otra acción" }).click();

    const toast = page.locator("#popup-message-container .toaster-container");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("Esa acción ya está en esta rutina");
    await expect(ov.locator(".ca-arm-row")).toHaveCount(1); // not staged twice

    const stacksAboveModal = await page.evaluate(() => {
      const t = document.querySelector("#popup-message-container .toaster-container") as HTMLElement | null;
      const m = document.querySelector(".overlay-modal-content") as HTMLElement | null;
      if (!t || !m) return false;
      const r = t.getBoundingClientRect();
      const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const toastZ = Number(getComputedStyle(t).zIndex);
      const modalZ = Number(getComputedStyle(m).zIndex);
      return !!(topEl && t.contains(topEl)) && toastZ > modalZ;
    });
    expect(stacksAboveModal).toBe(true);
  });

  test("save succeeds even when the post-save list refresh fails: closes with a warning, not an error (B2 / 1.3)", async ({ page }) => {
    let getEffectsDynamicCalls = 0;
    await page.route("**/api/get-effects-dynamic", (route) => {
      getEffectsDynamicCalls += 1;
      if (getEffectsDynamicCalls === 1) return route.fulfill(json(fx.effects)); // initial boot sync
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
    });
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/api/set-effect")) posts.push(r.url());
    });

    const ov = await openCreateOverlay(page);
    // "Turn off" (not "true", like fx.effects[0]'s dev-ceiling/sen-motion rule) — the D2
    // client pre-check would otherwise flag this as a pre-existing duplicate and block the
    // POST this test exists to exercise.
    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("sen-motion");
    await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();
    await ov.locator("#ca-device-select").selectOption("dev-ceiling");
    await ov.locator(".toggle-button", { hasText: "Apagar" }).click();

    await ov.locator("button.btn-primary", { hasText: "Guardar rutina" }).click();

    // Closes on the strength of the POST alone (D5 optimistic close) — a broken background
    // refresh must not re-open the modal, wedge the app, or read as a save failure.
    await expect(page.locator(".overlay-modal-content")).toBeHidden({ timeout: 5000 });
    const toast = page.locator("#popup-message-container .toaster-container");
    await expect(toast).toContainText(/la lista no se refrescó/);
    expect(posts.length).toBe(1);

    // The app stays usable — a fresh overlay still opens normally afterward.
    await page.locator(".effects-actions .add-range-btn", { hasText: "Agregar rutina" }).click();
    await expect(page.locator("#create-automation")).toBeVisible();
  });

  test("double-tapping Save while the request is pending still posts once (1.3)", async ({ page }) => {
    let resolveRoute: (() => void) | null = null;
    await page.route("**/api/set-effect", async (route) => {
      await new Promise<void>((resolve) => { resolveRoute = resolve; });
      return route.fulfill(json({ success: true }));
    });
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/api/set-effect")) posts.push(r.url());
    });

    const ov = await openCreateOverlay(page);
    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("sen-motion");
    await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();
    await ov.locator("#ca-device-select").selectOption("dev-ceiling");
    await ov.locator(".toggle-button", { hasText: "Apagar" }).click();

    const saveBtn = ov.locator("button.btn-primary", { hasText: "Guardar rutina" });
    await saveBtn.click();
    // The first tap already latches `saving` + the .busy (pointer-events:none) class, so a real
    // second tap couldn't even land on the button. Dispatch the second click programmatically —
    // this is what actually proves the JS-level guard (the authoritative one per D5), not just
    // the CSS affordance that stops a normal double-tap from reaching the handler at all.
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll<HTMLButtonElement>("#create-automation button.btn-primary"))
        .find((b) => b.textContent?.includes("Guardar"));
      btn?.click();
    });
    await page.waitForTimeout(150);
    expect(posts.length).toBe(1); // the guard blocked the second tap before any second request

    resolveRoute?.();
    await expect(page.locator(".overlay-modal-content")).toBeHidden({ timeout: 5000 });
    expect(posts.length).toBe(1);
  });

  test("a stuck-open modal (e.g. a hung save) doesn't block a totally different overlay from opening (B3 / 1.4)", async ({ page }) => {
    await page.route("**/api/set-effect", () => {}); // never resolves — a genuinely wedged overlay

    const ov = await openCreateOverlay(page);
    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("sen-motion");
    await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();
    await ov.locator("#ca-device-select").selectOption("dev-kitchen"); // not fx.effects[0]'s target
    await ov.locator(".toggle-button", { hasText: "Encender" }).click();
    await ov.locator("button.btn-primary", { hasText: "Guardar rutina" }).click();
    await page.waitForTimeout(300);
    await expect(page.locator("#create-automation")).toBeVisible(); // still open — the save never resolved

    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    // A DIFFERENT overlay template entirely (the per-row focused edit sheet, #edit-automation,
    // opened from an EXISTING rule's ✎ — fx.effects[0] is a simple single-arm rule so it's
    // editable) — proves the fix is generic, not something specific to create-automation
    // reopening itself. (A device tile's overlay would make an even stronger cross-VIEW case,
    // but Home's tiles aren't mounted at all here — switching tabs is a separate concern from
    // what B3/1.4 guards.) The row's ✎ is legitimately covered by the open overlay's
    // full-screen backdrop (expected — this isn't a hit-testing test), so dispatch the click
    // programmatically, same as the CTA in the tests above.
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>(".effect-row .effect-edit")?.click();
    });
    await expect(page.locator("#edit-automation")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("#create-automation")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  // ── Duplicate UX (EFFECT_CREATION_REPAIR Phase 3 / D2) ──────────────────────────────────
  // Two cases: the client-side pre-check (findDuplicateEffect against store.get('effects'))
  // catches an exact duplicate before any network call; a stubbed 409 proves the server-side
  // belt still produces the identical user-facing outcome for state the client hasn't caught
  // up with yet. Both must leave the modal open — this is a rejected save, not a completed one.

  test("saving an exact duplicate of an existing rule shows 'already exists' and posts nothing (3.2 pre-check)", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/api/set-effect")) posts.push(r.url());
    });

    const ov = await openCreateOverlay(page);
    // Recreate fx.effects[0] verbatim: sen-motion (presence, true) -> dev-ceiling power = true.
    // Structurally identical to the already-loaded rule, so the client pre-check must catch
    // it before saveEffect() ever fires a POST.
    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("sen-motion");
    await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();
    await ov.locator("#ca-device-select").selectOption("dev-ceiling");
    await ov.locator(".toggle-button", { hasText: "Encender" }).click();

    await ov.locator("button.btn-primary", { hasText: "Guardar rutina" }).click();

    const toast = page.locator("#popup-message-container .toaster-container");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("Esa rutina ya existe");
    await expect(page.locator("#create-automation")).toBeVisible(); // rejected save — modal stays open
    expect(posts.length).toBe(0); // the pre-check blocked it before any request reached the network
    expect(errors).toEqual([]);
  });

  test("a stubbed 409 from the server shows the same 'already exists' toast and keeps the modal open (3.2 belt case)", async ({ page }) => {
    await page.route("**/api/set-effect", (route) =>
      route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ ok: false, duplicate: true, existingId: 1 }) }),
    );
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/api/set-effect")) posts.push(r.url());
    });

    const ov = await openCreateOverlay(page);
    // dev-kitchen / sen-presence has no match anywhere in fx.effects, so the CLIENT pre-check
    // finds nothing and lets the POST through — this isolates the server-409 handling path
    // (DuplicateEffectError) from the pre-check exercised by the previous test.
    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("sen-presence");
    await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();
    await ov.locator("#ca-device-select").selectOption("dev-kitchen");
    await ov.locator(".toggle-button", { hasText: "Encender" }).click();

    await ov.locator("button.btn-primary", { hasText: "Guardar rutina" }).click();

    const toast = page.locator("#popup-message-container .toaster-container");
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("Esa rutina ya existe");
    await expect(page.locator("#create-automation")).toBeVisible(); // rejected save — modal stays open
    expect(posts.length).toBe(1); // this time the request DID reach the (stubbed) server
  });

  // ── Sleep sounds (SATELLITE_SLEEP_SOUNDS 6.9) ───────────────────────────────────────────
  // A satellite's `type` is "value" (its channels are number-shaped), but the only
  // automatable channel is the boolean master toggle — the numeric "Set to" input must
  // never appear for it, and the staged arm must carry a real boolean `true`, never the
  // number a naive numeric fallthrough would have staged (which the firmware's
  // "1"/"true" string parse reads as OFF).
  test("a noise-capable satellite is a boolean automation target; a pre-noise satellite stays excluded", async ({ page }) => {
    const posts: any[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/api/set-effect")) posts.push(r.postDataJSON());
    });

    const ov = await openCreateOverlay(page);
    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("sen-motion");
    await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();

    const options = await ov.locator("#ca-device-select option").allTextContents();
    expect(options.some((t) => t.includes("Oficina"))).toBe(true); // dev-sat: noise-capable
    expect(options.some((t) => t.includes("Sala Sat"))).toBe(false); // dev-sat2: pre-noise firmware, excluded

    await ov.locator("#ca-device-select").selectOption("dev-sat");
    await expect(ov.locator("#ca-setto-input")).toHaveCount(0); // never the numeric input for a satellite
    // The on/off control says WHAT it turns on — a bare «Encender / Apagar» on a bocina means nothing.
    await expect(ov.locator(".form-group", { has: page.locator(".toggle-button", { hasText: "Encender" }) }).locator("label")).toHaveText("Sonidos para dormir");
    await ov.locator(".toggle-button", { hasText: "Encender" }).click();

    await ov.locator("button.btn-primary", { hasText: "Guardar rutina" }).click();
    await expect(page.locator(".overlay-modal-content")).toBeHidden({ timeout: 5000 });
    expect(posts.length).toBe(1);
    // The regression this test exists to catch: a numeric fallthrough would have staged
    // {channel:"noise", value:40}-shaped junk (or worse, coerced something OFF-reading).
    expect(posts[0]?.effect?.arms[0].set).toEqual({ nodeId: "dev-sat", channel: "noise", value: true });
  });
});

// ── The real house, 2026-11-28 (the Rutinas audit) ──────────────────────────────────────────
// One dimmable light «Cocina», one bocina «Cocina», the cooler «Aire oficina», three presence
// sensors, and the two rules that live on the hub: a three-action rule (id 161) and the
// simple «nobody → lights off» rule whose value is 0 (id 162).
const houseDevices = [
  { id: "280157858428", name: "Cocina", value: { volume: 70, mic: true, battery: 100, wake: true, eco: false, noise: false, noiseLevel: 100, noiseTimerMin: 0, noiseLayers: [] }, type: "value", deviceCategory: "voice-satellite", manual: false, operationalRanges: [], zone: "cocina" },
  { id: "10260975", name: "Aire oficina", value: { fan: false, water: false, target: 24, "room-temp": 26, "unit-temp": 19 }, type: "value", deviceCategory: "evap-cooler", manual: false, operationalRanges: [], zone: "oficina" },
  { id: "10039254", name: "Cocina", value: 40, type: "value", deviceCategory: "dimmable-light", manual: false, operationalRanges: [], zone: "cocina" },
  { id: "c110-6946", name: "Cocina", value: null, type: "value", deviceCategory: "camera", manual: false, operationalRanges: [], zone: "cocina" },
];
const houseEffects = [
  { id: 161, enabled: true, trigger: { source: "sensor", nodeId: "10192655", channel: "presence" }, arms: [
    { when: [{ kind: "time", op: "between", from: "06:00", to: "10:00" }], set: { nodeId: "10039254", channel: "brightness", value: 40 } },
    { when: [{ kind: "time", op: "between", from: "10:00", to: "20:00" }], set: { nodeId: "10039254", channel: "brightness", value: 80 } },
    { when: [{ kind: "time", op: "between", from: "20:00", to: "06:00" }], set: { nodeId: "10039254", channel: "brightness", value: 20 } },
  ] },
  { id: 162, enabled: true, trigger: { source: "sensor", nodeId: "10192655", channel: "presence" }, arms: [
    { when: [{ kind: "sensor", nodeId: "10192655", channel: "presence", op: "eq", value: false }], set: { nodeId: "10039254", channel: "brightness", value: 0 } },
  ] },
  // A rule the builder has no controls for (a state condition): toggle + trash only.
  { id: 163, enabled: true, trigger: { source: "sensor", nodeId: "9675492", channel: "presence" }, arms: [
    { when: [{ kind: "state", nodeId: "10039254", channel: "brightness", op: "gt", value: 50 }], set: { nodeId: "10260975", channel: "fan", value: true } },
    { when: [], set: { nodeId: "10260975", channel: "fan", value: false } },
  ] },
];

const SHOTS = path.resolve(process.cwd(), "test-results", "automations");
fs.mkdirSync(SHOTS, { recursive: true });

for (const vp of [{ name: "desktop", width: 1280, height: 800 }, { name: "phone", width: 390, height: 844 }]) {
  test.describe(`rutinas — the real house (${vp.name})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test.beforeEach(async ({ context, page }) => {
      await seedSession(context, true);
      await page.route("**/socket.io/**", (r) => r.abort());
      await page.route("**/vision/**", (r) => r.fulfill(json({ ok: true })));
      await page.route("**/memory/**", (r) => r.fulfill(json({ ok: true, candidates: [] })));
      await page.route("**/api/**", (r) => r.fulfill(json({ success: true })));
      await page.route("**/api/auth/me", (r) => r.fulfill(json({ user: { id: "u1", username: "david", displayName: "David", prefs: {} } })));
      await page.route("**/api/get-devices", (r) => r.fulfill(json(houseDevices)));
      await page.route("**/api/get-sensors", (r) => r.fulfill(json(realSensors)));
      await page.route("**/api/get-effects-dynamic", (r) => r.fulfill(json(houseEffects)));
      await page.route("**/api/get-effects", (r) => r.fulfill(json([])));
      await page.route("**/api/get-zones", (r) => r.fulfill(json(["sala", "cocina", "comedor", "oficina"])));
      await page.route("**/api/update-effect", (r) => r.fulfill(json({ ok: true, id: r.request().postDataJSON()?.id })));
    });

    async function openRutinas(page: import("@playwright/test").Page) {
      await page.goto("/");
      await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
      await page.locator(".menu-item", { hasText: "Rutinas" }).first().click();
      await expect(page.locator(".effect-row")).toHaveCount(3);
    }
    const row = (page: import("@playwright/test").Page, text: string) => page.locator(".effect-row", { hasText: text });
    // Screenshot once the sheet has stopped moving (its entrance settles over a few frames).
    const shot = async (page: import("@playwright/test").Page, name: string) => {
      const content = page.locator(".overlay-modal-content .content");
      await expect(content).not.toHaveClass(/opening/); // the grow-from-rect entrance has a 150ms lead-in
      const rect = () => content.evaluate((el) => JSON.stringify(el.getBoundingClientRect()));
      let last = "";
      for (let i = 0; i < 40; i++) {
        const now = await rect();
        if (now === last) break;
        last = now;
        await page.waitForTimeout(100);
      }
      await page.screenshot({ path: path.join(SHOTS, `${name}-${vp.name}.png`) });
    };

    test("the edit sheet is a styled sheet and shows a value of 0 as «0»", async ({ page }) => {
      await openRutinas(page);
      await row(page, "no hay nadie").locator(".effect-edit").click();
      const ed = page.locator("#edit-automation");
      await expect(ed).toBeVisible();

      // Same anatomy as every other sheet: the shared column, a header block, real padding.
      await expect(ed).toHaveClass(/edit-container/);
      await expect(ed.locator(".overlay-header .oh-title")).toHaveText("Editar rutina");
      const box = await ed.evaluate((el) => {
        const cs = getComputedStyle(el);
        return { padLeft: parseFloat(cs.paddingLeft), padTop: parseFloat(cs.paddingTop), width: el.getBoundingClientRect().width };
      });
      expect(box.padLeft).toBeGreaterThanOrEqual(16);
      expect(box.padTop).toBeGreaterThanOrEqual(16);
      expect(box.width).toBeLessThanOrEqual(560); // the max-width reading column
      // Labels are not jammed against their controls.
      const gap = await ed.locator(".form-group").first().evaluate((el) => parseFloat(getComputedStyle(el).rowGap));
      expect(gap).toBeGreaterThanOrEqual(8);

      // 0 is a value, not "nothing": the field shows it, and it names what it sets.
      await expect(ed.locator("#edit-setto-input")).toHaveValue("0");
      await expect(ed.locator(".form-group", { has: page.locator("#edit-setto-input") }).locator("label")).toHaveText("Cocina · Brillo");
      await expect(ed.locator(".ca-unit")).toHaveText("%");
      await expect(ed.locator(".toggle-button.active")).toHaveText("No hay nadie");
      await expect(ed.locator(".edit-sentence")).toHaveText("Cuando no hay nadie en la cocina, apagar la luz Cocina.");
      await shot(page, "edit-sheet");

      // The sentence follows the edit, an empty number can't be saved, and Save replaces by id.
      await ed.locator("#edit-setto-input").fill("");
      await expect(ed.locator("button.btn-primary")).toHaveClass(/busy/);
      await ed.locator("#edit-setto-input").fill("15");
      await expect(ed.locator(".edit-sentence")).toHaveText("Cuando no hay nadie en la cocina, poner la luz Cocina al 15%.");
      const [req] = await Promise.all([
        page.waitForRequest((r) => r.url().includes("/api/update-effect") && r.method() === "POST"),
        ed.locator("button.btn-primary", { hasText: "Guardar cambios" }).click(),
      ]);
      expect(req.postDataJSON().id).toBe(162);
      expect(req.postDataJSON().effect.arms[0].set).toEqual({ nodeId: "10039254", channel: "brightness", value: 15 });
      await expect(page.locator(".overlay-modal-content")).toBeHidden({ timeout: 5000 });
    });

    test("the builder's steps appear in order, unnumbered, and Save only once there is a trigger and an action", async ({ page }) => {
      await openRutinas(page);
      await page.locator(".effects-actions .add-range-btn", { hasText: "Agregar rutina" }).click();
      const ov = page.locator("#create-automation");
      await expect(ov).toBeVisible();
      const titles = async () => (await ov.locator(".section-title").allTextContents()).map((t) => t.replace(/\s+/g, " ").trim());

      // Nothing chosen: only «Cuando», a quiet next-step line, no review section, no Save.
      expect(await titles()).toEqual(["Cuando"]);
      await expect(ov.locator(".ca-save-section")).toHaveCount(0);
      await expect(ov.locator("button.btn-primary")).toHaveCount(0);
      await expect(ov.locator(".ca-next")).toHaveText("Elige con qué se activa esta rutina.");
      await shot(page, "builder-empty");

      await ov.locator(".toggle-button", { hasText: "Un sensor" }).click();
      expect(await titles()).toEqual(["Cuando", "Hacer"]);
      await expect(ov.locator("button.btn-primary")).toHaveCount(0);
      await ov.locator("#ca-sensor-select").selectOption("10192655");
      await ov.locator(".toggle-button", { hasText: /^Hay alguien$/ }).click();
      await expect(ov.locator("button.btn-primary")).toHaveCount(0); // a trigger alone is not a rule

      await ov.locator("#ca-device-select").selectOption("10039254");
      expect(await titles()).toEqual(["Cuando", "Hacer", "Solo si (opcional)", "Revisar y guardar"]);
      expect((await titles()).some((t) => /\d/.test(t))).toBe(false); // no step numbers to skip
      const save = ov.locator("button.btn-primary", { hasText: "Guardar rutina" });
      await expect(save).toHaveClass(/busy/); // shown, but not pressable until the action is complete
      await ov.locator("#ca-setto-input").fill("60");
      await expect(save).not.toHaveClass(/busy/);
      await expect(ov.locator(".ca-preview")).toHaveText("Cuando hay alguien en la cocina, poner la luz Cocina al 60%.");
    });

    test("a device is only a target for what a rutina can set, and the control names it", async ({ page }) => {
      await openRutinas(page);
      await page.locator(".effects-actions .add-range-btn", { hasText: "Agregar rutina" }).click();
      const ov = page.locator("#create-automation");
      await ov.locator(".toggle-button", { hasText: "Una hora" }).click();

      // The bocina: its one thing a rutina sets is the sleep sounds — the control says so.
      await ov.locator("#ca-device-select").selectOption("280157858428");
      const onOff = ov.locator(".form-group", { has: page.locator(".toggle-button", { hasText: "Encender" }) });
      await expect(onOff.locator("label")).toHaveText("Sonidos para dormir");
      await expect(ov.locator(".ca-channels")).toHaveCount(0);

      // The cooler has several: nothing to turn on until one is chosen, then it is named.
      await ov.locator("#ca-device-select").selectOption("10260975");
      await expect(ov.locator(".ca-channels .toggle-button")).toHaveText(["Ventilador", "Bomba de agua", "Temperatura deseada"]);
      await expect(ov.locator(".toggle-button", { hasText: "Encender" })).toHaveCount(0);
      await expect(ov.locator("#ca-setto-input")).toHaveCount(0);
      await ov.locator(".ca-channels .toggle-button", { hasText: "Ventilador" }).click();
      await expect(onOff.locator("label")).toHaveText("Ventilador");
      await ov.locator(".ca-channels .toggle-button", { hasText: "Temperatura deseada" }).click();
      await expect(ov.locator(".form-group", { has: page.locator("#ca-setto-input") }).locator("label")).toHaveText("Poner temperatura deseada en");

      // A plain light keeps the bare «Hacer» (on/off is the whole device)… the dimmable names its level.
      await ov.locator("#ca-device-select").selectOption("10039254");
      await expect(ov.locator(".form-group", { has: page.locator("#ca-setto-input") }).locator("label")).toHaveText("Poner brillo en");
    });

    test("the time bubbles stay inside the track's own box and merge instead of overlapping", async ({ page }) => {
      await openRutinas(page);
      await page.locator(".effects-actions .add-range-btn", { hasText: "Agregar rutina" }).click();
      const ov = page.locator("#create-automation");

      // Trigger track («Una hora»): the bubble must not ride up onto the buttons above it.
      await ov.locator(".toggle-button", { hasText: "Una hora" }).click();
      await page.waitForSelector("#ca-when-time-mount .tt-bubble");
      const clears = async (mount: string) => {
        const m = (await ov.locator(mount).boundingBox())!;
        const b = (await ov.locator(`${mount} .tt-bubble:visible`).first().boundingBox())!;
        expect(b.y).toBeGreaterThanOrEqual(m.y); // inside the component's own box
        expect(b.x).toBeGreaterThanOrEqual(m.x - 1);
        expect(b.x + b.width).toBeLessThanOrEqual(m.x + m.width + 1);
      };
      await clears("#ca-when-time-mount");
      await expect(ov.locator("#ca-when-time-mount .tt-bubble")).toHaveText("08:00");

      // Guard track, default 08:00–09:00: ONE merged bubble, below the «Entre» row.
      await ov.locator("#ca-device-select").selectOption("10039254");
      await ov.locator(".toggle-button", { hasText: "A cierta hora" }).click();
      await ov.locator(".toggle-button", { hasText: /^Entre$/ }).click();
      await page.waitForSelector("#ca-guard-time-mount .tt-bubble");
      const visible = ov.locator("#ca-guard-time-mount .tt-bubble:visible");
      await expect(visible).toHaveCount(1);
      await expect(visible).toHaveText("08:00 – 09:00");
      await clears("#ca-guard-time-mount");
      const buttons = (await ov.locator(".toggle-button", { hasText: /^Entre$/ }).boundingBox())!;
      const bubble = (await visible.boundingBox())!;
      expect(bubble.y).toBeGreaterThanOrEqual(buttons.y + buttons.height);
      await ov.locator("#ca-guard-time-mount").scrollIntoViewIfNeeded();
      await shot(page, "builder-guard-between");

      // Far apart again → two separate bubbles.
      await ov.locator('#ca-guard-time-mount input[data-kind="to"]').fill("20:00");
      await ov.locator('#ca-guard-time-mount input[data-kind="to"]').dispatchEvent("change");
      await expect(visible).toHaveText(["08:00", "20:00"]);
    });

    test("the rule with several actions opens in the builder pre-filled, and saving replaces it", async ({ page }) => {
      const adds: any[] = [];
      page.on("request", (r) => {
        if (r.method() === "POST" && /\/api\/set-effects?$/.test(r.url())) adds.push(r.postDataJSON());
      });
      await openRutinas(page);

      // Every rule the editors can reproduce exactly gets the pencil; the one with a
      // condition the builder has no control for keeps only toggle + trash.
      await expect(row(page, "06:00").locator(".effect-edit")).toHaveCount(1);
      await expect(row(page, "no hay nadie").locator(".effect-edit")).toHaveCount(1);
      await expect(row(page, "Aire oficina").locator(".effect-edit")).toHaveCount(0);

      await row(page, "06:00").locator(".effect-edit").click();
      const ov = page.locator("#create-automation");
      await expect(ov).toBeVisible();
      await expect(ov.locator(".oh-title")).toHaveText("Editar rutina");
      await expect(ov.locator("#ca-sensor-select")).toHaveValue("10192655");
      await expect(ov.locator(".toggle-button.active", { hasText: "Un sensor" })).toHaveCount(1);
      const arms = ov.locator(".ca-arm-row .ca-arm-label");
      await expect(arms).toHaveText([
        "Poner la luz Cocina al 40% (de 06:00 a 10:00)",
        "Poner la luz Cocina al 80% (de 10:00 a 20:00)",
        "Poner la luz Cocina al 20% (de 20:00 a 06:00)",
      ]);
      const save = ov.locator("button.btn-primary", { hasText: "Guardar cambios" });
      await expect(save).not.toHaveClass(/busy/);
      await shot(page, "builder-edit-multi");

      // Change the middle action 80 → 70 and save.
      await ov.locator(".ca-arm-row").nth(1).locator(".ca-arm-edit").click();
      await expect(ov.locator("#ca-device-select")).toHaveValue("10039254");
      await expect(ov.locator("#ca-setto-input")).toHaveValue("80");
      await expect(ov.locator('#ca-guard-time-mount input[data-kind="from"]')).toHaveValue("10:00");
      await ov.locator("#ca-setto-input").fill("70");
      await ov.locator("button", { hasText: "Guardar acción" }).click();
      await expect(arms.nth(1)).toHaveText("Poner la luz Cocina al 70% (de 10:00 a 20:00)");

      const [req] = await Promise.all([
        page.waitForRequest((r) => r.url().includes("/api/update-effect") && r.method() === "POST"),
        save.click(),
      ]);
      const body = req.postDataJSON();
      expect(body.id).toBe(161); // the SAME rule, replaced in place
      expect(body.effect.enabled).toBe(true);
      expect(body.effect.trigger).toEqual(houseEffects[0].trigger);
      expect(body.effect.arms).toEqual([
        houseEffects[0].arms[0],
        { when: [{ kind: "time", op: "between", from: "10:00", to: "20:00" }], set: { nodeId: "10039254", channel: "brightness", value: 70 } },
        houseEffects[0].arms[2],
      ]);
      await expect(page.locator(".overlay-modal-content")).toBeHidden({ timeout: 5000 });
      expect(adds).toEqual([]); // never added as a second rule
    });
  });
}
