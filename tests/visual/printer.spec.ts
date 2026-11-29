import { test, expect } from "@playwright/test";
import { seedSession, stubBackend } from "./stub";
import { gotoRoom } from "./nav";
import * as fx from "./fixtures";

// The 3D printer (printer-node on a Pi): a wide glance tile on Home (status line,
// progress while a job is on, nozzle and bed), and a sheet on tap with the live
// camera, the job and its controls, temperatures, the G-code library and history.
const json = (body: any, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });

const printing = {
  state: "printing", online: true, printing: true, progress: 37.4, nozzle: 200.2, nozzleTarget: 200,
  bed: 60, bedTarget: 60, power: "none", file: "cube50.gcode", layer: 93, layers: 250,
  elapsedS: 3290, remainingS: 5507, error: "",
};
const printer = (value: any) => ({
  id: "printer-1", deviceCategory: "printer", name: "Printer", zone: "Garage", value, type: "value",
  manual: false, operationalRanges: [],
  channels: [
    { key: "printing", role: "sensor", kind: "boolean", writable: false },
    { key: "online", role: "sensor", kind: "boolean", writable: false },
  ],
});
const files = {
  files: [
    { name: "cube50.gcode", uploaded: "2026-11-27T20:01:48Z", scan: { bytes: 601188, estimatedSeconds: 8797, filamentMeters: 11.77, layers: 250, nozzleTemp: 200, bedTemp: 60 } },
    { name: "bracket_v2.gcode", uploaded: "2026-11-26T10:00:00Z", scan: { bytes: 2400000, estimatedSeconds: 4300, filamentMeters: 5.2, layers: 120, nozzleTemp: 210, bedTemp: 60, warnings: ["asks for more lines per second than the link carries"] } },
  ],
};
const history = { jobs: [
  { file: "dry.gcode", started: "2026-11-27T19:50:47Z", result: "done", seconds: 17 },
  { file: "heat.gcode", started: "2026-11-27T19:42:48Z", result: "cancelled", seconds: 110 },
] };
// 1x1 JPEG so the camera <img> loads (a real stream is multipart; one frame is enough here).
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");

async function boot(page: any, context: any, value: any, opts: { camera?: boolean } = {}) {
  const calls: { method: string; path: string; body: string }[] = [];
  await seedSession(context, true);
  await stubBackend(page);
  await page.route("**/api/get-devices", (r: any) => r.fulfill(json([...fx.devices, printer(value)])));
  await page.route("**/api/printer/printer-1/**", async (r: any) => {
    const req = r.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/printer\/printer-1\//, "");
    if (req.method() !== "GET") {
      calls.push({ method: req.method(), path, body: req.postData() || "" });
      return r.fulfill(json({ ok: true }));
    }
    if (path === "files") return r.fulfill(json(files));
    if (path === "history") return r.fulfill(json(history));
    if (path === "status") return r.fulfill(json({ ...value, job: { resends: 2, timeouts: 0 }, disk: { freeBytes: 4.7e9 }, version: "20261117.1" }));
    if (path === "camera") return opts.camera === false ? r.fulfill(json({ error: "printer camera unreachable" }, 502)) : r.fulfill(json({ running: false }));
    if (path === "camera/stream") return r.fulfill({ status: 200, contentType: "image/jpeg", body: JPEG });
    return r.fulfill(json({}));
  });
  return calls;
}

test.describe("3D printer", () => {
  test("tile: status line, progress with the layer, nozzle and bed", async ({ page, context }) => {
    await boot(page, context, printing);
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoRoom(page, "Garage"); // the fixture printer lives in the Garage
    const tile = page.locator("#tile-printer-1");
    await tile.waitFor({ timeout: 30_000 });
    await expect(tile).toHaveClass(/cat-printer/);
    await expect(tile).toHaveClass(/wide/);
    await expect(tile.locator(".tile-status")).toHaveText("Imprimiendo cube50 · faltan 1h 31m");
    const readouts = tile.locator(".readout");
    await expect(readouts).toHaveCount(3);
    await expect(readouts.nth(0)).toContainText("37%");
    await expect(readouts.nth(0)).toContainText("capa 93/250");
    await expect(readouts.nth(1)).toContainText("200°");
    await expect(readouts.nth(1)).toContainText("boquilla → 200°");
    await expect(readouts.nth(2)).toContainText("60°");
    await tile.screenshot({ path: "test-results/printer-tile-desktop.png" });
  });

  test("tile when idle: no progress readout", async ({ page, context }) => {
    await boot(page, context, { state: "idle", online: true, printing: false, progress: 0, nozzle: 21, nozzleTarget: 0, bed: 22, bedTarget: 0, file: "" });
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoRoom(page, "Garage"); // the fixture printer lives in the Garage
    const tile = page.locator("#tile-printer-1");
    await tile.waitFor({ timeout: 30_000 });
    await expect(tile.locator(".tile-status")).toHaveText("En reposo");
    await expect(tile.locator(".readout")).toHaveCount(2);
    await tile.screenshot({ path: "test-results/printer-tile-mobile-idle.png" });
  });

  for (const vp of [{ name: "desktop", width: 1280, height: 900 }, { name: "mobile", width: 390, height: 844 }]) {
    test(`sheet while printing (${vp.name}): camera, job, files, controls`, async ({ page, context }) => {
      const calls = await boot(page, context, printing);
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await gotoRoom(page, "Garage"); // the fixture printer lives in the Garage
      await page.locator("#tile-printer-1").waitFor({ timeout: 30_000 });
      await page.locator("#tile-printer-1 .tile-name").click();

      const sheet = page.locator(".printer-sheet");
      await sheet.waitFor();
      await expect(sheet.locator(".printer-state")).toHaveText("Imprimiendo");
      await expect(sheet.locator(".printer-file")).toHaveText("cube50");
      await expect(sheet.locator(".printer-pct")).toHaveText("37%");
      await expect(sheet.locator(".status-value").nth(0)).toHaveText("93/250");
      await expect(sheet.locator(".status-value").nth(1)).toHaveText("54m");
      await expect(sheet.locator(".status-value").nth(2)).toHaveText("1h 31m");

      // The camera mounts once its health check answered.
      await expect(sheet.locator(".printer-cam-wrap")).toHaveClass(/shown/);
      await expect(sheet.locator("#printer-cam img")).toHaveCount(1);

      // Files: both listed with their scan; no Print button while a job is on,
      // and the file being printed cannot be deleted.
      const rows = sheet.locator(".printer-file-row");
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText("2h 26m · 11.8 m · 250 capas · 200° / 60°");
      await expect(rows.nth(1).locator(".printer-file-warn")).toContainText("more lines per second");
      await expect(sheet.getByRole("button", { name: "Imprimir", exact: true })).toHaveCount(0);
      await expect(rows.nth(0).locator(".printer-file-del")).toHaveCount(0);
      await expect(rows.nth(1).locator(".printer-file-del")).toHaveCount(1);
      await page.screenshot({ path: `test-results/printer-sheet-${vp.name}.png` });

      // Pause goes to the hub; cancel is two steps.
      await sheet.getByRole("button", { name: "Pausar" }).click();
      await expect.poll(() => calls.map((c) => c.path)).toContain("pause");
      await sheet.getByRole("button", { name: "Cancelar impresión" }).click();
      expect(calls.map((c) => c.path)).not.toContain("cancel");
      await sheet.getByRole("button", { name: "Seguir imprimiendo" }).click();
      await sheet.getByRole("button", { name: "Cancelar impresión" }).click();
      await sheet.getByRole("button", { name: "Sí, cancelar la impresión" }).click();
      await expect.poll(() => calls.map((c) => c.path)).toContain("cancel");

      // The sheet stays inside the viewport and scrolls inside itself.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  test("one sheet: the tile's ⋯ opens the same sheet, which carries name and room", async ({ page, context }) => {
    await boot(page, context, printing);
    await page.setViewportSize({ width: 390, height: 844 });
    await gotoRoom(page, "Garage"); // the fixture printer lives in the Garage
    await page.locator("#tile-printer-1").waitFor({ timeout: 30_000 });
    await page.locator("#tile-printer-1 .tile-edit").click();
    const sheet = page.locator(".printer-sheet");
    await sheet.waitFor();
    await expect(sheet.locator(".printer-state")).toHaveText("Imprimiendo");
    await expect(sheet.locator("#printer-cam img")).toHaveCount(1);
    await sheet.locator(".printer-settings summary").click();
    await expect(sheet.locator("#printer-1_name")).toHaveValue("Printer");
    await expect(sheet.locator("#printer-1_zone")).toHaveValue("Garage");
    // The Pinned strip is gone from Home, and its switch with it.
    await expect(sheet.locator(".pin-row")).toHaveCount(0);
    await sheet.locator(".printer-settings").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/printer-sheet-settings-mobile.png" });
  });

  test("sheet when idle: print a file in two steps; no camera service = no camera box", async ({ page, context }) => {
    const calls = await boot(page, context, { state: "idle", online: true, printing: false, progress: 0, nozzle: 21, nozzleTarget: 0, bed: 22, bedTarget: 0, file: "" }, { camera: false });
    await page.setViewportSize({ width: 1280, height: 900 });
    await gotoRoom(page, "Garage"); // the fixture printer lives in the Garage
    await page.locator("#tile-printer-1").waitFor({ timeout: 30_000 });
    await page.locator("#tile-printer-1 .tile-name").click();
    const sheet = page.locator(".printer-sheet");
    await sheet.waitFor();
    await expect(sheet.locator(".printer-file-row")).toHaveCount(2);
    await expect(sheet.locator(".printer-cam-wrap")).not.toHaveClass(/shown/);
    await expect(sheet.locator(".printer-file")).toHaveCount(0); // no job section

    const row = sheet.locator(".printer-file-row").nth(0);
    await row.getByRole("button", { name: "Imprimir" }).click();
    expect(calls).toHaveLength(0);
    await row.getByRole("button", { name: "Empezar" }).click();
    await expect.poll(() => calls.find((c) => c.path === "print")?.body).toBe(JSON.stringify({ file: "cube50.gcode" }));
    await page.screenshot({ path: "test-results/printer-sheet-idle.png" });
  });
});
