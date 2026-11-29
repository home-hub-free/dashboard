import { test, expect } from "@playwright/test";
import { seedSession, stubBackend } from "./stub";
import { expectOverlayScrollSane } from "./scroll-checks";

// Functional smoke: the redesign is CSS/markup-only, so every interaction must
// still work. These guard the highest-value paths after the restyle.
test.describe("functionality intact", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.beforeEach(async ({ context, page }) => {
    await seedSession(context, true);
    await stubBackend(page);
  });

  test("tapping a light tile writes to the device", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });

    // First tile is the Ceiling light. Its power switch is the one-tap toggle (the
    // tile body opens the sheet — asserted right below).
    const [req] = await Promise.all([
      page.waitForRequest((r) => r.url().includes("/api/device-update") && r.method() === "POST"),
      page.locator("#devices .device-tile").first().locator(".tile-switch").click(),
    ]);
    const body = req.postDataJSON();
    expect(body.id).toBe("dev-ceiling");
    expect(body).toHaveProperty("channel");
    // One tap rule: the tile body never writes — it opens the device's sheet, which
    // closes again with its own button and with Escape.
    await page.locator("#devices .device-tile").first().locator(".tile-body").click();
    await expect(page.locator(".edit-container .oh-title")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".overlay-modal-content")).toHaveCount(0);
    expect(errors, "no uncaught JS errors").toEqual([]);
  });

  test("all menus mount their views without errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });

    await page.locator(".menu-item", { hasText: "Rutinas" }).first().click();
    await expect(page.locator(".effects-list")).toBeVisible();
    await expect(page.locator(".effect-container").first()).toBeVisible();

    await page.locator(".menu-item", { hasText: "Catalina" }).first().click();
    await expect(page.locator(".assistant-view")).toBeVisible();
    await expect(page.locator(".voice-talk")).toBeVisible();

    // Settings (household/account) is now its own destination, split out of Assistant.
    await page.locator(".menu-item", { hasText: "Ajustes" }).first().click();
    await expect(page.locator(".settings-view")).toBeVisible();
    await expect(page.locator(".settings-view .signed-in-row")).toBeVisible();

    await page.locator(".menu-item", { hasText: "Inicio" }).first().click();
    // The house bar's date + lights blocks are unconditional (.hs-weather is gated on data).
    await expect(page.locator("#home-status .hs-day")).toBeVisible();
    await expect(page.locator("#home-status .hs-lights")).toBeVisible();
    await expect(page.locator("#devices .device-tile").first()).toBeVisible();

    expect(errors, "no uncaught JS errors").toEqual([]);
  });

  test("discovery cards are readable and the Automate action fires", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    await page.locator(".menu-item", { hasText: "Rutinas" }).first().click();
    // Suggestions now collapse into a one-row count banner by default — expand it to reveal the cards.
    await page.locator(".discovery-banner").click();
    await page.waitForSelector(".discovery-card", { timeout: 20_000 });

    // Guard the reported bug: card text must not render black-on-dark.
    const color = await page
      .locator(".discovery-line")
      .first()
      .evaluate((el) => getComputedStyle(el).color);
    expect(color).not.toBe("rgb(0, 0, 0)");

    // Accepting a suggestion still records it on memory-service.
    const accepts: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("candidates/accept")) accepts.push(r.url());
    });
    await page.locator(".discovery-accept").first().click();
    await page.waitForTimeout(1000);
    expect(accepts.length, "accept POST fired").toBeGreaterThan(0);
  });

  test("settings member text is readable (not black on dark)", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    await page.locator(".menu-item", { hasText: "Ajustes" }).first().click();
    await page.waitForSelector(".household-row .household-display", { timeout: 20_000 });

    const color = await page
      .locator(".household-row .household-display")
      .first()
      .evaluate((el) => getComputedStyle(el).color);
    expect(color).not.toBe("rgb(0, 0, 0)");
  });

  test("an automation row can be toggled off", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    await page.locator(".menu-item", { hasText: "Rutinas" }).first().click();
    await page.waitForSelector(".effect-row .effect-switch", { timeout: 20_000 });

    const [req] = await Promise.all([
      page.waitForRequest((r) => r.url().includes("/api/set-effect-enabled") && r.method() === "POST"),
      page.locator(".effect-row .effect-switch").first().click(),
    ]);
    const body = req.postDataJSON();
    expect(body).toHaveProperty("id");
    expect(body).toHaveProperty("enabled");
  });

  test("a value-sensor rule authored with 'lower than' posts op 'lt' (comparison regression)", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    await page.locator(".menu-item", { hasText: "Rutinas" }).first().click();
    await page.locator(".effects-actions .add-range-btn", { hasText: "Agregar rutina" }).click();
    const ov = page.locator("#create-automation");
    await expect(ov).toBeVisible({ timeout: 10_000 });

    // Walk the unified form: a temp/humidity sensor trigger → LOWER than → dimmable target.
    await ov.locator(".toggle-button", { hasText: "Un sensor" }).first().click();
    await ov.locator("select").first().selectOption("sen-th2");
    await ov.locator(".toggle-button", { hasText: "Temperatura" }).click();
    await ov.locator(".toggle-button", { hasText: "Baja de" }).click();
    await ov.locator("#ca-threshold-input").fill("22");
    await ov.locator("#ca-device-select").selectOption("dev-bedroom");
    await ov.locator("#ca-setto-input").fill("40");

    const [req] = await Promise.all([
      page.waitForRequest((r) => r.url().includes("/api/set-effect") && r.method() === "POST"),
      ov.locator("button.btn-primary", { hasText: "Guardar rutina" }).click(),
    ]);
    // The chosen comparison must reach the stored rule — the bug wrote it to a field the
    // builder never read, so every value-sensor rule defaulted to op 'eq'.
    const cond = req.postDataJSON().effect.arms[0].when[0];
    expect(cond.op).toBe("lt");
  });

  test("a simple rule opens the focused edit overlay and saves in place", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    await page.locator(".menu-item", { hasText: "Rutinas" }).first().click();
    await page.waitForSelector(".effect-row .effect-edit", { timeout: 20_000 });

    // The ✎ on a simple single-arm rule opens the focused edit surface (not the cascading form).
    await page.locator(".effect-row .effect-edit").first().click();
    await expect(page.locator("#edit-automation")).toBeVisible();
    // It is a styled sheet like the others: the shared column + header block.
    await expect(page.locator("#edit-automation.edit-container .overlay-header .oh-title")).toHaveText("Editar rutina");

    // Saving posts the rebuilt rule to /update-effect (id preserved → in-place replace).
    const [req] = await Promise.all([
      page.waitForRequest((r) => r.url().includes("/api/update-effect") && r.method() === "POST"),
      page.locator("#edit-automation button.btn-primary", { hasText: "Guardar cambios" }).click(),
    ]);
    const body = req.postDataJSON();
    expect(body).toHaveProperty("id");
    expect(body).toHaveProperty("effect");
  });

  test("opening a device overlay + expanding Advanced works", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    await page.locator(".device-tile .tile-edit").first().click();
    await expect(page.locator(".oh-title")).toBeVisible();
    await expect(page.locator(".edit-container")).toBeVisible();

    // Advanced (installer + active-hours) is collapsed by default; expanding it
    // must render the single 24h timeline without error.
    await page.locator(".overlay-advanced > summary").click();
    await expect(page.locator(".time-bar.day-bar")).toBeVisible();

    // Standing scroll-sanity coverage (EFFECT_CREATION_FOLLOWUPS 1.1/1.2), run
    // with Advanced expanded so the overlay is at its fullest content.
    await expectOverlayScrollSane(page);
    expect(errors, "no uncaught JS errors").toEqual([]);
  });
});

// The detail overlay must not overflow horizontally on a narrow (phone) panel —
// a stray full-width element (e.g. the zone "Add" button hit by the global button
// reset) made it scroll sideways and clip content.
test.describe("overlay fits narrow viewports", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ context, page }) => {
    await seedSession(context, true);
    await stubBackend(page);
  });

  test("device overlay does not overflow horizontally", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    // The cooler is the content-heaviest overlay; expand Advanced too.
    await page.locator(".device-tile.cat-evap-cooler .tile-edit").first().click();
    await page.waitForSelector(".edit-container", { timeout: 20_000 });
    await page.locator(".overlay-advanced > summary").click().catch(() => {});
    await page.waitForTimeout(300);

    const overflow = await page.evaluate(() => {
      const c = document.querySelector(".overlay-modal-content .content") as HTMLElement;
      return c.scrollWidth - c.clientWidth;
    });
    expect(overflow, "no horizontal overflow in the overlay").toBeLessThanOrEqual(1);
  });
});
