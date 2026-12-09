import { test, expect } from "@playwright/test";
import { seedSession, stubBackend } from "./stub";
import { gotoRoom } from "./nav";
import * as fx from "./fixtures";

// Voice-satellite battery: the tile carries NO battery readout (status, not
// action — it lives in the detail sheet's Controls section), except the one
// fact that IS immediate: "Low battery" joins the status line at ≤25%. The
// sheet shows the self-reported % when a cell is present and hides the row
// entirely when the device reports -1 ("battery slot empty").
test.describe("satellite battery", () => {
  test.beforeEach(async ({ context, page }) => {
    await seedSession(context, true);
    await stubBackend(page);
  });

  test("tile stays readout-free; the sheet shows % and hides when no battery", async ({ page }) => {
    // A tile exists only while its room is the open one: dev-sat lives in Bedroom.
    await gotoRoom(page, "Bedroom");

    // Tile: no battery readout, no low-battery warning at 72%.
    const sat = page.locator("#tile-dev-sat");
    await expect(sat.locator(".readout")).toHaveCount(0);
    await expect(sat.locator(".tile-status")).not.toContainText(/bater/i);

    // Detail sheet: Controls section carries the real %.
    await sat.locator(".tile-edit.iconoir-more-horiz").click();
    const overlay = page.locator(".edit-container");
    await expect(overlay.locator(".status-item", { hasText: "Batería" })).toContainText("72%");

    // The battery-less satellite hides the row in its sheet too.
    await gotoRoom(page, "Kitchen");
    const sat2 = page.locator("#tile-dev-sat2");
    await expect(sat2.locator(".readout")).toHaveCount(0);
    await sat2.locator(".tile-edit.iconoir-more-horiz").click();
    await expect(page.locator(".edit-container .oh-title")).toHaveText("Sala Sat");
    await expect(page.locator(".edit-container .status-item", { hasText: "Batería" })).toHaveCount(0);
  });
});

// Sensor-node battery: the chip carries the cell's % with a level icon (amber when
// low, red on a charger fault); the sheet adds the voltage, one sentence when it is
// full, low or faulty, and when the reading came. A sensor without one shows nothing.
test.describe("sensor node battery", () => {
  const json = (body: any) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

  test.beforeEach(async ({ context, page }) => {
    await seedSession(context, true);
    await stubBackend(page);
    const now = Date.now();
    const sensors = fx.sensors.map((s) => {
      if (s.id === "sen-th1") return { ...s, value: "22.4:48.6", sleepS: 600, battery: 100, batteryMv: 4170, chargerFault: false, batteryAt: now - 4 * 60_000 };
      if (s.id === "sen-th2") return { ...s, value: "24.1:41.0", sleepS: 600, battery: 15, batteryMv: 3680, chargerFault: false, batteryAt: now - 2 * 3600_000 };
      return s; // sen-th3: a sensor without a battery
    });
    await page.route("**/api/get-sensors", (r) => r.fulfill(json(sensors)));
  });

  test("chip and sheet show the % with its icon (no voltage), its state and when it was read", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoRoom(page, "Bedroom");
    const full = page.locator("#chip-sen-th1 .chip-batt");
    await expect(full).toHaveText("100%");
    await expect(full.locator("i")).toHaveClass(/iconoir-battery-full/);
    await expect(full).not.toHaveClass(/low|fault/);
    await page.locator("#chip-sen-th1").screenshot({ path: "test-results/battery-chip.png" });

    await page.locator("#chip-sen-th1").click();
    const sheet = page.locator(".edit-container .sensor-battery");
    await expect(sheet.locator(".status-item", { hasText: "Batería" })).toHaveText(/Batería\s*100%\s*$/);
    await expect(sheet.locator(".batt-value i")).toHaveClass(/iconoir-battery-full/);
    await expect(sheet).not.toContainText(" V");
    await expect(sheet.locator(".batt-note")).toHaveText("Llena.");
    await expect(sheet.locator(".setting-hint")).toContainText("Leída a las");
    await page.waitForTimeout(600);
    await page.screenshot({ path: "test-results/battery-sheet.png" });

    // Low and silent for two hours (three wakes missed): amber, and the sheet says so.
    await page.keyboard.press("Escape");
    await gotoRoom(page, "Living Room");
    const low = page.locator("#chip-sen-th2 .chip-batt");
    await expect(low).toHaveText("15%");
    await expect(low).toHaveClass(/low/);
    await page.locator("#chip-sen-th2").screenshot({ path: "test-results/battery-chip-low.png" });
    await page.locator("#chip-sen-th2").click();
    await expect(page.locator(".edit-container .sensor-battery .batt-note")).toContainText("Baja");
    await expect(page.locator(".edit-container .sensor-battery .setting-hint")).toContainText("Sin lectura desde las");

    // No battery, no battery.
    await page.keyboard.press("Escape");
    await gotoRoom(page, "Outdoor");
    await expect(page.locator("#chip-sen-th3 .chip-batt")).toHaveCount(0);
    await page.locator("#chip-sen-th3").click();
    await expect(page.locator(".edit-container .sensor-battery")).toHaveCount(0);
  });
});
