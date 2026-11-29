import { test, expect } from "@playwright/test";
import { seedSession, stubBackend } from "./stub";
import * as fx from "./fixtures";

// Sensor-node climate sensors report a ± and their on-site self-heating
// calibration state (devices/sensor-node/src/thermal.h). The ± sits beside the
// temperature on the chip and the room header, in the label face and tertiary
// ink; the sheet explains the state and carries "Placed here" (two-step).
// Sensors without a ± (DHT boards, old firmware) render exactly as before.
const json = (body: any) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

const sensors = fx.sensors.map((s) => {
  if (s.id === "sen-th1") {
    return { ...s, value: "22.4:48.6", acc: 0.3, cal: { state: "waiting", why: "settling", n: 1, of: 3, offset: 5.8 } };
  }
  if (s.id === "sen-th2") {
    return { ...s, value: "24.1:41.0", acc: 1.0, cal: { state: "uncalibrated", n: 0, of: 3, offset: 6.2 } };
  }
  return s; // sen-th3: no ± (plain DHT-style sensor)
});

test.describe("climate calibration ±", () => {
  let placed: string[] = [];

  test.beforeEach(async ({ context, page }) => {
    placed = [];
    await seedSession(context, true);
    await stubBackend(page);
    await page.route("**/api/get-sensors", (r) => r.fulfill(json(sensors)));
    await page.route("**/api/sensor-placed", async (r) => {
      placed.push(JSON.parse(r.request().postData() || "{}").id);
      await r.fulfill(json({ ok: true, placedAt: 1762600000 }));
    });
  });

  test("± on chip and room header; none on a sensor without one", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await page.waitForSelector("#chip-sen-th1", { timeout: 30_000 });

    const acc = page.locator("#chip-sen-th1 .metric .acc");
    await expect(acc).toHaveText("±0.3");
    await expect(page.locator("#chip-sen-th2 .metric .acc")).toHaveText("±1.0");
    await expect(page.locator("#chip-sen-th3 .acc")).toHaveCount(0);

    // Room header: the ± follows the temperature, before the humidity.
    const header = page.locator("#zsec-Bedroom .zone-env");
    await expect(header).toHaveText("22.4°±0.3 · 48.6%");
    await expect(header.locator(".acc")).toHaveText("±0.3");

    // Discreet: not the reading's font, not its color, smaller.
    const style = await acc.evaluate((el) => {
      const a = getComputedStyle(el);
      const m = getComputedStyle(el.parentElement!);
      return { aFont: a.fontFamily, mFont: m.fontFamily, aColor: a.color, mColor: m.color, aSize: parseFloat(a.fontSize), mSize: parseFloat(m.fontSize) };
    });
    expect(style.aFont).not.toBe(style.mFont);
    expect(style.aColor).not.toBe(style.mColor);
    expect(style.aSize).toBeLessThan(style.mSize);

    await page.locator("#chip-sen-th1").screenshot({ path: "test-results/climate-chip.png" });
    await page.screenshot({ path: "test-results/climate-home.png", fullPage: true });
  });

  test("sheet explains the state; Placed here asks first, then posts", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.waitForSelector("#chip-sen-th1", { timeout: 30_000 });
    await page.locator("#chip-sen-th1").click();
    // Installer tools sit behind the sensor sheet's one fold.
    await page.locator(".edit-container details.overlay-advanced > summary", { hasText: "Calibración y diagnóstico" }).click();

    const sheet = page.locator(".edit-container .climate-cal-setting");
    await expect(sheet.locator(".cal-state")).toContainText("Calibrando: 1 de 3 ciclos, esperando a que el sensor se estabilice.");
    await expect(sheet.locator(".cal-acc")).toHaveText("±0.3 °C · se restan 5.8 °C del calor del propio sensor");

    await sheet.getByRole("button", { name: "Ya está en su lugar" }).click();
    await expect(sheet.locator(".calibrate-disclaimer")).toContainText("3 o 4 horas");
    await page.locator(".edit-container").screenshot({ path: "test-results/climate-sheet-confirm.png" });
    expect(placed).toEqual([]);

    await sheet.getByRole("button", { name: "Calibrar aquí" }).click();
    await expect.poll(() => placed).toEqual(["sen-th1"]);
    await expect(sheet.getByRole("button", { name: "Ya está en su lugar" })).toBeVisible();
  });

  test("a sensor without calibration has no calibration section", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#chip-sen-th3", { timeout: 30_000 });
    await page.locator("#chip-sen-th3").click();
    await expect(page.locator(".edit-container .oh-title")).toHaveText("Outdoor");
    await expect(page.locator(".edit-container .climate-cal-setting")).toHaveCount(0);
  });
});
