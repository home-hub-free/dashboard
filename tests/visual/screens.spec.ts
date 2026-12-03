import { test, expect, Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";
import { seedSession, stubBackend } from "./stub";
import * as fx from "./fixtures";
import { openMenu, openRoom, waitHome } from "./nav";

// Where screenshots land. Run with SHOT_LABEL=before to capture the baseline.
const LABEL = process.env.SHOT_LABEL || "after";
const OUT = path.resolve("/opt/home-hub-free/designs/dashboard-redesign/screens", LABEL);
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { tag: "desktop", width: 1280, height: 800 },
  { tag: "mobile", width: 390, height: 844 },
  // The wall panel is the PRIMARY surface (>= $bp-wall triggers wall density).
  { tag: "wall", width: 1680, height: 1050 },
];

async function shot(page: Page, name: string, tag: string, fullPage = true) {
  await page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`), fullPage });
}

async function gotoHome(page: Page) {
  await page.goto("/");
  await waitHome(page).catch(() => {});
  await page.waitForTimeout(600);
}

// Rutinas and Ajustes are rows under «Más»; the shared helper knows the path.
const clickMenu = openMenu;

for (const vp of VIEWPORTS) {
  test.describe(vp.tag, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test.beforeEach(async ({ context, page }) => {
      await seedSession(context, true);
      await stubBackend(page);
      page.on("pageerror", (e) => console.log(`[pageerror ${vp.tag}] ${e.message}`));
    });

    test("home", async ({ page }) => {
      await gotoHome(page);
      await shot(page, "home", vp.tag);
    });

    // One room open: on a wide screen beside the list, on a phone in place of it.
    // Living Room is the fullest room (lights, blinds, cooler, two sensors).
    test("room open", async ({ page }) => {
      await gotoHome(page);
      await openRoom(page, "Living Room");
      await page.waitForTimeout(600);
      await shot(page, "room", vp.tag);
    });

    // The list with roomless "things" under the rooms (a loose light + the printer).
    // A room is opened once first (and, on a phone, closed again) so the rows are
    // there whatever the load path does — func.spec asserts they show on load.
    test("home with things", async ({ page }) => {
      const things = [
        { id: "dev-loose", deviceCategory: "light", name: "Lámpara suelta", zone: "", value: true, type: "boolean", manual: false, operationalRanges: [] },
        { id: "printer-1", deviceCategory: "printer", name: "Impresora", value: { state: "printing", online: true, printing: true, progress: 37.4, nozzle: 200, nozzleTarget: 200, bed: 60, bedTarget: 60, file: "cube50.gcode", layer: 93, layers: 250, elapsedS: 3290, remainingS: 5507 }, type: "value", manual: false, operationalRanges: [] },
      ];
      await page.route("**/api/get-devices", (r) =>
        r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([...fx.devices, ...things]) }));
      await gotoHome(page);
      await openRoom(page, "Kitchen");
      if (vp.tag === "mobile") await page.locator("#devices .room-back:visible").click().catch(() => {});
      await page.waitForTimeout(600);
      await shot(page, "home-things", vp.tag);
    });

    test("more", async ({ page }) => {
      await gotoHome(page);
      await clickMenu(page, "Más");
      await page.waitForSelector(".more-view .more-row", { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(400);
      await shot(page, "more", vp.tag);
    });

    test("lists", async ({ page }) => {
      await gotoHome(page);
      await clickMenu(page, "Más");
      await page.locator(".more-view .more-row", { hasText: "Listas" }).click();
      await page.waitForSelector("#lists .list-item", { timeout: 20_000 });
      expect(await page.locator("#lists .list-card").count()).toBe(3);
      expect(await page.locator("#lists .list-item").count()).toBe(4);
      await page.waitForTimeout(400);
      await shot(page, "lists", vp.tag);
    });

    test("profiles", async ({ page }) => {
      await gotoHome(page);
      await clickMenu(page, "Perfiles");
      await page.waitForSelector("#profiles .profile-card", { timeout: 20_000 });
      expect(await page.locator("#profiles .profile-card").count()).toBe(2);
      expect(await page.locator("#profiles .profile-way").count()).toBe(6);
      expect(await page.locator("#profiles .profile-way.settled").count()).toBe(1);
      expect(await page.locator("#profiles .profile-note").count()).toBe(3);
      expect(await page.locator("#profiles .profile-name").count()).toBe(2);
      await page.waitForTimeout(400);
      await shot(page, "profiles", vp.tag);
    });

    test("automations", async ({ page }) => {
      await gotoHome(page);
      await clickMenu(page, "Rutinas");
      await page.waitForSelector(".effects-list", { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(600);
      await shot(page, "automations", vp.tag);
    });

    test("harness", async ({ page }) => {
      // The open conversation: a thought, tools that ran and failed, prose with a table and code, a call waiting.
      await gotoHome(page);
      await clickMenu(page, "Catalina");
      await page.waitForSelector(".hx-tool.waiting", { timeout: 20_000 });
      await page.waitForTimeout(400);
      await shot(page, "harness", vp.tag);
    });

    test("harness files", async ({ page }) => {
      // The harness's own files: the list on the left, an instructions file open in place of the conversation.
      await gotoHome(page);
      await clickMenu(page, "Catalina");
      await page.waitForSelector(".hx-tool.waiting", { timeout: 20_000 });
      if (vp.tag === "mobile") await page.locator(".hx-back").click();
      await page.locator(".hx-left .toggle-button", { hasText: "Archivos" }).click();
      await page.locator(".hx-file-row").nth(0).click();
      await page.locator(".hx-file-row", { hasText: "HOUSE.md" }).click();
      await page.waitForSelector("#hx-fileview .hx-md", { timeout: 10_000 });
      await shot(page, "harness-files", vp.tag);
    });

    test("harness conversations", async ({ page }) => {
      // An older conversation with a summarised start; phones first show the list pane.
      await gotoHome(page);
      await clickMenu(page, "Catalina");
      await page.waitForSelector(".hx-tool.waiting", { timeout: 20_000 });
      if (vp.tag === "mobile") {
        await page.locator(".hx-back").click();
        await page.waitForTimeout(200);
        await shot(page, "harness-list", vp.tag);
      }
      await page.locator(".hx-row", { hasText: "kitchen light rule" }).first().click();
      await page.waitForSelector(".hx-compact", { timeout: 10_000 });
      await shot(page, "harness-old", vp.tag);
    });

    test("agenda", async ({ page }) => {
      await gotoHome(page);
      await clickMenu(page, "Agenda");
      await page.waitForSelector("#agenda .agenda-row, #agenda .agenda-empty", { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(600);
      await shot(page, "agenda", vp.tag);
    });

    test("agenda-overlay", async ({ page }) => {
      await gotoHome(page);
      await clickMenu(page, "Agenda");
      await page.waitForSelector("#agenda .agenda-row, #agenda .agenda-empty", { timeout: 20_000 }).catch(() => {});
      await page.locator("#agenda .agenda-actions .btn-primary").click().catch(() => {});
      await page.waitForSelector("#agenda-item", { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(800);
      await shot(page, "agenda-overlay", vp.tag, false);
    });

    test("settings", async ({ page }) => {
      await gotoHome(page);
      await clickMenu(page, "Ajustes");
      await page.waitForSelector(".settings-view", { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(600);
      await shot(page, "settings", vp.tag);
    });

    test("device-overlay", async ({ page }) => {
      await gotoHome(page);
      await openRoom(page, "Living Room");
      await page.locator(".device-tile .tile-edit").first().click().catch(() => {});
      await page.waitForSelector(".oh-title", { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(800);
      await shot(page, "device-overlay", vp.tag, false);
    });

    test("sensor-overlay", async ({ page }) => {
      await gotoHome(page);
      await openRoom(page, "Living Room");
      await page.locator(".sensor-chip").first().click().catch(() => {});
      await page.waitForSelector(".oh-title", { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(800);
      await shot(page, "sensor-overlay", vp.tag, false);
    });
  });
}

test.describe("login", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.beforeEach(async ({ context, page }) => {
    await seedSession(context, false);
    await stubBackend(page);
  });
  test("login", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("input", { timeout: 20_000 }).catch(() => {});
    await page.waitForTimeout(600);
    await shot(page, "login", "desktop", false);
  });
});
