import { test, expect } from "@playwright/test";
import { seedSession, stubBackend } from "./stub";
import { gotoHome, navTab, openMenu, openRoom, roomPage, roomRow, waitHome } from "./nav";
import * as fx from "./fixtures";
import { expectOverlayScrollSane } from "./scroll-checks";

// Functional smoke: these guard the highest-value interaction paths.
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
    await waitHome(page);

    // The Living Room's first tile is the Ceiling light. Its power switch is the
    // one-tap toggle (the tile body opens the sheet — asserted right below).
    const living = await openRoom(page, "Living Room");
    await expect(living.locator(".device-tile").first()).toHaveAttribute("id", "tile-dev-ceiling");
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
    await expect(page.locator(".overlay-modal-content .sheet-close")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".overlay-modal-content")).toHaveCount(0);
    // …and with its own close button.
    await page.locator("#tile-dev-ceiling .tile-body").click();
    await expect(page.locator(".edit-container .oh-title")).toBeVisible();
    await page.locator(".overlay-modal-content .sheet-close").click();
    await expect(page.locator(".overlay-modal-content")).toHaveCount(0);
    expect(errors, "no uncaught JS errors").toEqual([]);
  });

  test("all menus mount their views without errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    await waitHome(page);

    await openMenu(page, "Rutinas");
    await expect(page.locator(".effects-list")).toBeVisible();
    await expect(page.locator(".effect-container").first()).toBeVisible();

    await openMenu(page, "Catalina");
    await expect(page.locator(".harness-view")).toBeVisible();
    await expect(page.locator(".hx-input")).toBeVisible();

    // Settings (household/account) is now its own destination, split out of Assistant.
    await openMenu(page, "Ajustes");
    await expect(page.locator(".settings-view")).toBeVisible();
    await expect(page.locator(".settings-view .signed-in-row")).toBeVisible();

    await openMenu(page, "Casa");
    await expect(page.locator("#devices .casa-row").first()).toBeVisible();
    // The house bar's date + lights blocks are unconditional (.hs-weather is gated on data).
    await expect(page.locator("#home-status .hs-day")).toBeVisible();
    await expect(page.locator("#home-status .hs-lights")).toBeVisible();
    await openRoom(page, "Living Room");
    await expect(page.locator("#devices .device-tile").first()).toBeVisible();

    expect(errors, "no uncaught JS errors").toEqual([]);
  });

  test("discovery cards are readable and the Automate action fires", async ({ page }) => {
    await page.goto("/");
    await waitHome(page);
    await openMenu(page, "Rutinas");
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
    await waitHome(page);
    await openMenu(page, "Ajustes");
    await page.waitForSelector(".household-row .household-display", { timeout: 20_000 });

    const color = await page
      .locator(".household-row .household-display")
      .first()
      .evaluate((el) => getComputedStyle(el).color);
    expect(color).not.toBe("rgb(0, 0, 0)");
  });

  test("an automation row can be toggled off", async ({ page }) => {
    await page.goto("/");
    await waitHome(page);
    await openMenu(page, "Rutinas");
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
    await waitHome(page);
    await openMenu(page, "Rutinas");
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
    await waitHome(page);
    await openMenu(page, "Rutinas");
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
    await waitHome(page);
    await openRoom(page, "Living Room");
    await page.locator(".device-tile .tile-edit").first().click();
    await expect(page.locator(".oh-title")).toBeVisible();
    await expect(page.locator(".edit-container")).toBeVisible();

    // «Ajustes del dispositivo» (name, room, Automático/Manual, installer + active
    // hours) is collapsed by default; expanding it must render the mode toggle and
    // the single 24h timeline without error.
    const fold = page.locator(".edit-container details.overlay-advanced", { has: page.locator("summary", { hasText: "Ajustes del dispositivo" }) });
    const mode = fold.locator(".toggle-button", { hasText: /^\s*Automático\s*$/ });
    await expect(mode).toBeHidden();
    await fold.locator("summary").click();
    await expect(mode).toBeVisible();
    await expect(mode).toHaveClass(/active/);
    await expect(fold.locator(".toggle-button", { hasText: /^\s*Manual\s*$/ })).toBeVisible();
    // The pin switch left with the Pinned strip.
    await expect(page.locator(".edit-container .pin-row")).toHaveCount(0);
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
    await waitHome(page);
    // The cooler is the content-heaviest overlay; expand Advanced too. On a phone a
    // tile exists only once its room's row is tapped.
    await openRoom(page, "Living Room");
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

// ── Casa: the room list + the one open room ───────────────────────────────────────
// Home is a list of room rows (each says what is true in the room and carries the
// room's light switch) and ONE open room. >= 900px: the first room is open beside the
// list; below: the list alone until a row is tapped, then the room alone, and
// `.room-back` returns to the list. Devices with no room are "things": a row each.
const json = (data: any) => ({ status: 200, contentType: "application/json", body: JSON.stringify(data) });

// Two roomless devices on top of the shared fixture: a plain light and the printer.
const roomless = [
  { id: "dev-loose", deviceCategory: "light", name: "Lámpara suelta", zone: "", value: false, type: "boolean", manual: false, operationalRanges: [] },
  { id: "printer-1", deviceCategory: "printer", name: "Ender", value: { state: "idle", online: true, printing: false, progress: 0, nozzle: 21, nozzleTarget: 0, bed: 22, bedTarget: 0, file: "" }, type: "value", manual: false, operationalRanges: [],
    channels: [{ key: "printing", role: "sensor", kind: "boolean", writable: false }, { key: "online", role: "sensor", kind: "boolean", writable: false }] },
];

for (const vp of [
  { tag: "desktop", width: 1280, height: 800, wide: true },
  { tag: "phone", width: 390, height: 844, wide: false },
]) {
  test.describe(`casa (${vp.tag} ${vp.width}×${vp.height})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });
    let errors: string[] = [];

    test.beforeEach(async ({ context, page }) => {
      errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await seedSession(context, true);
      await stubBackend(page);
    });
    test.afterEach(() => {
      expect(errors, "no uncaught JS errors").toEqual([]);
    });

    /** No sideways scroll, and nothing in the list pokes out of its row. */
    async function expectListFits(page: any) {
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over, "no horizontal page scroll").toBeLessThanOrEqual(1);
      const poking = await page.evaluate(() =>
        [...document.querySelectorAll("#devices .room-list .casa-row")].flatMap((row) => {
          const r = row.getBoundingClientRect();
          return [...row.querySelectorAll(".rr-name, .rr-say, .rr-switch.shown")]
            .filter((el) => {
              const b = el.getBoundingClientRect();
              return b.width > 0 && (b.left < r.left - 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.bottom > r.bottom + 1);
            })
            .map((el) => `${row.id} › ${el.className}`);
        }),
      );
      expect(poking, "row content stays inside its row").toEqual([]);
    }

    test("the list shows one row per room, each saying what is true there", async ({ page }) => {
      await gotoHome(page);
      const rows = page.locator("#devices .room-list .casa-row:not(.thing-row)");
      // Every fixture room, in registry order, then the room the vision poll adds for
      // the roster-only camera ("entrance") — exactly one row each.
      await expect(rows).toHaveCount(fx.zones.length + 1);
      await expect(rows.locator(".rr-name")).toHaveText([...fx.zones, "Entrance"]);
      for (const zone of fx.zones) await expect(roomRow(page, zone)).toHaveCount(1);

      // A room with a presence/motion sensor says whether someone is there.
      const living = roomRow(page, "Living Room").locator(".rr-say");
      await expect(living).toContainText("Hay alguien");
      await expect(living).toHaveClass(/someone/);
      await expect(roomRow(page, "Hallway").locator(".rr-say")).toHaveText("No hay nadie");
      // …and what is on: two lights, the cooler, the reading of its climate sensor.
      await expect(living).toContainText("2 luces encendidas");
      await expect(living).toContainText("aire encendido");
      await expect(living).toContainText("26°");
      // A light left in manual is said on its room's row.
      await expect(roomRow(page, "Kitchen").locator(".rr-say")).toContainText("luz en manual");
      // Cameras speak for the room they watch: by name when someone is recognised,
      // «Nadie a la vista» when the room has only a camera and nobody is in view.
      await expect(roomRow(page, "entrance").locator(".rr-say")).toContainText("David");
      await expect(roomRow(page, "Garage").locator(".rr-say")).toHaveText("Nadie a la vista");
      // Never «Vacío».
      await expect(page.locator("#devices .room-list")).not.toContainText("Vacío");

      // The switch is there only where the room has a light.
      for (const zone of ["Living Room", "Kitchen", "Bedroom"]) await expect(roomRow(page, zone).locator(".rr-switch")).toBeVisible();
      for (const zone of ["Hallway", "Garage", "Outdoor"]) await expect(roomRow(page, zone).locator(".rr-switch")).toBeHidden();
      await expect(roomRow(page, "Living Room").locator(".rr-switch")).toHaveClass(/\bon\b/);
      await expect(roomRow(page, "Kitchen").locator(".rr-switch")).not.toHaveClass(/\bon\b/);

      // No rail, filter or zone-head furniture.
      await expect(page.locator(".room-rail, .rail-chip, .device-filter, .zone-head, .zone-caret, .zsec-cameras")).toHaveCount(0);
      // The screen is called «Casa».
      await expect(page.locator("#header .header-title")).toHaveText("Casa");
      await expectListFits(page);
    });

    test(vp.wide ? "on load the first room is open beside the list" : "on load the screen is the list alone", async ({ page }) => {
      await gotoHome(page);
      await page.waitForTimeout(500); // past the first store sync + vision poll
      if (vp.wide) {
        // Wide: there is room for the list AND a room — the first one opens by itself
        // rather than leaving the right half of the screen empty.
        await expect(roomPage(page, "Living Room").locator(".room-head")).toBeVisible({ timeout: 5_000 });
        await expect(roomRow(page, "Living Room")).toHaveClass(/open/);
        await expect(page.locator("#tile-dev-ceiling")).toBeVisible();
        await expect(page.locator("#devices .room-list")).toBeVisible();
      } else {
        // Phone: the list alone — no room, no tile, no chip in the DOM.
        await expect(page.locator("#devices .casa")).not.toHaveClass(/has-open/);
        await expect(page.locator("#devices .device-tile:not(.skeleton)")).toHaveCount(0);
        await expect(page.locator("#devices .sensor-chip")).toHaveCount(0);
        await expect(page.locator("#devices .room-head")).toHaveCount(0);
      }
    });

    test("tapping a row opens that room; its tiles and sensors appear", async ({ page }) => {
      await gotoHome(page);
      const casa = page.locator("#devices .casa");
      const list = page.locator("#devices .room-list");

      await roomRow(page, "Kitchen").click();
      const kitchen = roomPage(page, "Kitchen");
      await expect(kitchen.locator(".room-head .zone-name")).toHaveText("Kitchen");
      await expect(kitchen.locator(".room-head .rr-say")).toContainText("luz en manual");
      // Exactly the Kitchen's devices, and only they, are on screen.
      await expect(kitchen.locator(".device-tile")).toHaveCount(3);
      for (const id of ["dev-kitchen", "dev-door", "dev-sat2"]) await expect(page.locator(`#tile-${id}`)).toBeVisible();
      await expect(page.locator("#devices .device-tile:not(.skeleton)")).toHaveCount(3);
      await expect(page.locator("#tile-dev-ceiling")).toHaveCount(0);
      await expect(roomRow(page, "Kitchen")).toHaveClass(/open/);

      if (!vp.wide) {
        // Phone: the room REPLACED the list; the back arrow returns to it.
        await expect(casa).toHaveClass(/has-open/);
        await expect(list).toBeHidden();
        await expect(kitchen.locator(".room-back")).toBeVisible();
        await kitchen.locator(".room-back").click();
        await expect(casa).not.toHaveClass(/has-open/);
        await expect(list).toBeVisible();
        await expect(page.locator("#devices .device-tile:not(.skeleton)")).toHaveCount(0);
        await roomRow(page, "Living Room").click();
      } else {
        // Wide: the list stays beside the room (no back arrow needed); another row
        // switches the open room.
        await expect(list).toBeVisible();
        await expect(page.locator("#devices .room-back:visible")).toHaveCount(0);
        await roomRow(page, "Living Room").click();
      }
      // A room's sensors come after its tiles.
      const living = roomPage(page, "Living Room");
      await expect(living.locator(".device-tile")).toHaveCount(4);
      await expect(living.locator(".zone-sensors .sensor-chip")).toHaveCount(2);
      await expect(page.locator("#chip-sen-motion .chip-reading")).toContainText("Hay alguien");
      await expect(page.locator("#tile-dev-kitchen")).toHaveCount(0);

      // Every room can be opened, and shows everything the fixture puts in it.
      const expected: Record<string, { tiles: number; chips: number }> = {};
      for (const zone of fx.zones) expected[zone] = { tiles: 0, chips: 0 };
      fx.devices.forEach((d) => expected[d.zone].tiles++);
      fx.sensors.forEach((s) => expected[s.zone].chips++);
      for (const zone of fx.zones) {
        if (!vp.wide && (await page.locator("#devices .room-back:visible").count())) await page.locator("#devices .room-back:visible").click();
        const room = await openRoom(page, zone);
        await expect(room.locator(".device-tile"), `${zone}: tiles`).toHaveCount(expected[zone].tiles);
        await expect(room.locator(".sensor-chip"), `${zone}: sensor chips`).toHaveCount(expected[zone].chips);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(over, `${zone}: no horizontal page scroll`).toBeLessThanOrEqual(1);
      }
      // A presence chip with nobody reads «No hay nadie» (Hallway is the last opened
      // room with one — reopen it).
      if (!vp.wide) await page.locator("#devices .room-back:visible").click();
      await openRoom(page, "Hallway");
      await expect(page.locator("#chip-sen-presence .chip-reading")).toContainText("No hay nadie");
    });

    test("a room row's switch writes to that room's light and does not open the room", async ({ page }) => {
      await gotoHome(page);
      const updates: any[] = [];
      page.on("request", (r) => {
        if (r.url().includes("/api/device-update") && r.method() === "POST") updates.push(r.postDataJSON());
      });

      // Kitchen: one light, off → the switch turns it on.
      const sw = roomRow(page, "Kitchen").locator(".rr-switch");
      await expect(sw).toHaveAttribute("aria-label", "Encender las luces de Kitchen");
      const [req] = await Promise.all([
        page.waitForRequest((r) => r.url().includes("/api/device-update") && r.method() === "POST"),
        sw.click(),
      ]);
      expect(req.postDataJSON()).toMatchObject({ id: "dev-kitchen", value: true });
      await expect(sw).toHaveClass(/\bon\b/);
      await expect(sw).toHaveAttribute("aria-label", "Apagar las luces de Kitchen");
      await expect(roomRow(page, "Kitchen").locator(".rr-say")).toContainText("luz encendida");

      // The room did NOT open.
      await expect(roomPage(page, "Kitchen")).toHaveCount(0);
      await expect(page.locator("#tile-dev-kitchen")).toHaveCount(0);
      if (!vp.wide) await expect(page.locator("#devices .casa")).not.toHaveClass(/has-open/);

      // Living Room: two lights on → one tap turns BOTH off (and only the lights:
      // not the cooler, not the blinds), still without opening anything on a phone.
      await page.waitForTimeout(100);
      updates.length = 0;
      await roomRow(page, "Living Room").locator(".rr-switch").click();
      await expect.poll(() => updates.map((u) => u.id).sort()).toEqual(["dev-ceiling", "dev-lamp"]);
      expect(updates.find((u) => u.id === "dev-ceiling").value).toBe(false);
      expect(updates.find((u) => u.id === "dev-lamp").value).toBe(0);
      await expect(roomRow(page, "Living Room").locator(".rr-switch")).not.toHaveClass(/\bon\b/);
      await expect(roomRow(page, "Living Room").locator(".rr-say")).not.toContainText("luces encendidas");
      if (!vp.wide) await expect(page.locator("#devices .casa")).not.toHaveClass(/has-open/);
    });

    test("inside a room: a tile's switch and the head's «Apagar» write, and the room stays open", async ({ page }) => {
      await gotoHome(page);
      const room = await openRoom(page, "Living Room");
      const updates: any[] = [];
      page.on("request", (r) => {
        if (r.url().includes("/api/device-update") && r.method() === "POST") updates.push(r.postDataJSON());
      });
      const off = room.locator(".room-head .zone-off");
      await expect(off).toBeVisible();
      await expect(room.locator(".room-head .rr-say")).toContainText("2 luces encendidas");

      // One light off from its tile: the sentence follows, here and on the room's row.
      await page.locator("#tile-dev-ceiling .tile-switch").click();
      await expect.poll(() => updates.map((u) => u.id)).toEqual(["dev-ceiling"]);
      await expect(page.locator("#tile-dev-ceiling")).not.toHaveClass(/\bon\b/);
      await expect(room.locator(".room-head .rr-say")).toContainText("luz al 60%");
      if (vp.wide) await expect(roomRow(page, "Living Room").locator(".rr-say")).toContainText("luz al 60%");

      // «Apagar» turns off what is still on (the lamp), and only lights.
      await off.click();
      await expect.poll(() => updates.map((u) => u.id)).toEqual(["dev-ceiling", "dev-lamp"]);
      expect(updates[1].value).toBe(0);
      await expect(off).toBeHidden();
      await expect(room.locator(".room-head")).toBeVisible();
      await expect(room.locator(".device-tile")).toHaveCount(4);
      await expect(room.locator(".room-head .rr-say")).not.toContainText("luz");
      await expect(page.locator("#tile-dev-cooler")).toHaveClass(/\bon\b/);
    });

    test("a device with no room is a thing row as soon as Home loads", async ({ page }) => {
      await page.route("**/api/get-devices", (r) => r.fulfill(json([...fx.devices, ...roomless])));
      await gotoHome(page);
      // No interaction first: a thing has no tile, so its row is the ONLY way to it.
      await expect(page.locator("#devices .room-list .casa-row.thing-row")).toHaveCount(2, { timeout: 5_000 });
    });

    test("a device with no room is a thing row that opens its sheet", async ({ page }) => {
      await page.route("**/api/get-devices", (r) => r.fulfill(json([...fx.devices, ...roomless])));
      await page.route("**/api/printer/printer-1/**", (r) => r.fulfill(json({ files: [], jobs: [] })));
      await gotoHome(page);
      // Open a room once and come back to the list. This step should not be needed —
      // the test above asserts the rows are there on load — but it lets this test
      // cover the rows and their sheets on their own.
      await openRoom(page, "Hallway");
      if (!vp.wide) await page.locator("#devices .room-back:visible").click();

      // One row each, after the rooms; no «Sin cuarto» room is invented for them.
      const things = page.locator("#devices .room-list .casa-row.thing-row");
      await expect(things).toHaveCount(2);
      const loose = page.locator("#thing-dev-loose");
      await expect(loose.locator(".rr-name")).toHaveText("Lámpara suelta");
      await expect(page.locator("#thing-printer-1 .rr-name")).toHaveText("Ender");
      await expect(page.locator("#thing-printer-1 .rr-say")).toHaveText("En reposo");
      await expect(page.locator('#devices [id="row-_unassigned"]')).toHaveCount(0);
      const order = await page.locator("#devices .room-list .casa-row").evaluateAll((els) => els.map((e) => e.classList.contains("thing-row")));
      expect(order.indexOf(true), "things come after every room").toBe(order.length - 2);
      // A thing has no tile anywhere.
      await expect(page.locator("#tile-dev-loose, #tile-printer-1")).toHaveCount(0);
      await expectListFits(page);

      // Tap = the thing's own sheet; it closes with its button and with Escape.
      await loose.click();
      await expect(page.locator(".edit-container .oh-title")).toHaveText("Lámpara suelta");
      await page.locator(".overlay-modal-content .sheet-close").click();
      await expect(page.locator(".overlay-modal-content")).toHaveCount(0);
      // Opening a thing never opens a room.
      if (!vp.wide) await expect(page.locator("#devices .casa")).not.toHaveClass(/has-open/);

      await page.locator("#thing-printer-1").click();
      await expect(page.locator(".printer-sheet")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator(".overlay-modal-content")).toHaveCount(0);
    });

    test("a camera with no room is in «Sin cuarto»", async ({ page }) => {
      const devices = fx.devices.map((d) => (d.id === "dev-cam" ? { ...d, zone: "" } : d));
      await page.route("**/api/get-devices", (r) => r.fulfill(json(devices)));
      await gotoHome(page);
      await expect(roomRow(page, "_unassigned").locator(".rr-name")).toHaveText("Sin cuarto");
      await expect(page.locator("#thing-dev-cam")).toHaveCount(0);
      const room = await openRoom(page, "_unassigned");
      await expect(room.locator("#tile-dev-cam")).toBeVisible();
    });

    test("«Más» opens Listas, Rutinas and Ajustes, and stays the lit tab", async ({ page }) => {
      await gotoHome(page);
      // Four tabs, in this order; the old two are not tabs any more.
      const tabs = page.locator("#nav-bar .menu-item:not(.nav-refresh) .menu-item-text");
      await expect(tabs).toHaveText(["Casa", "Agenda", "Catalina", "Más"]); // the same four for every member
      await expect(navTab(page, "Casa")).toHaveClass(/active/);

      await navTab(page, "Más").click();
      // The family's rows (the owner's «Avanzado» card under them has its own).
      const rows = page.locator(".more-view").first().locator("button.more-row");
      await expect(rows).toHaveCount(4);
      await expect(rows.locator(".more-name")).toHaveText(["Listas", "Rutinas", "Ajustes", "Perfiles"]);
      await expect(navTab(page, "Más")).toHaveClass(/active/);

      await rows.nth(1).click();
      await expect(page.locator(".effects-list")).toBeVisible();
      await expect(page.locator(".effect-container").first()).toBeVisible();
      await expect(navTab(page, "Más")).toHaveClass(/active/);
      await expect(page.locator("#nav-bar .menu-item.active")).toHaveCount(1);

      // Back through «Más» to the other one.
      await navTab(page, "Más").click();
      await expect(rows).toHaveCount(4);
      await rows.nth(2).click();
      await expect(page.locator(".settings-view")).toBeVisible();
      await expect(page.locator(".settings-view .signed-in-row")).toBeVisible();
      await expect(navTab(page, "Más")).toHaveClass(/active/);
      await expect(page.locator("#nav-bar .menu-item.active")).toHaveCount(1);

      await navTab(page, "Casa").click();
      await waitHome(page);
      await expect(navTab(page, "Casa")).toHaveClass(/active/);
      await expect(navTab(page, "Más")).not.toHaveClass(/active/);
    });

    test("«Más» shows the owner «Avanzado»: the services' own pages, each a link that opens in its own tab", async ({ page }) => {
      await gotoHome(page);
      await navTab(page, "Más").click();
      await expect(page.locator(".more-group")).toHaveText("Avanzado");
      // The owner's own screens first, then the services' pages.
      await expect(page.locator(".more-view").nth(1).locator("button.more-row .more-name")).toHaveText(["Patrones", "Baterías", "Presencia"]);
      const links = page.locator(".more-view a.more-row");
      await expect(links.locator(".more-name")).toHaveText(["Memoria", "Lo que la casa oye", "Taller de Claudio", "Servicios", "Node-RED"]);
      for (const [i, at] of [":8144/memory.html", ":8144/listen.html", ":8144/eng.html", ":8200/", ":1880/"].entries()) {
        await expect(links.nth(i)).toHaveAttribute("href", `http://192.168.1.232${at}`);
        await expect(links.nth(i)).toHaveAttribute("target", "_blank");
      }
    });

    test("another member's «Más» has no «Avanzado»", async ({ context, page }) => {
      const ana = { ...fx.user, id: "u2", username: "ana", displayName: "Ana", owner: false };
      await context.addInitScript((user) => localStorage.setItem("authUser", JSON.stringify(user)), ana);
      await page.route("**/api/auth/me", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ user: ana }) }));
      await gotoHome(page);
      await navTab(page, "Más").click();
      await expect(page.locator(".more-view button.more-row")).toHaveCount(4);
      await expect(page.locator(".more-group")).toHaveCount(0);
      await expect(page.locator(".more-view a.more-row")).toHaveCount(0);
    });

    test("a room row answers the keyboard (it is announced as a button)", async ({ page }) => {
      await gotoHome(page);
      const row = roomRow(page, "Kitchen");
      await expect(row).toHaveAttribute("role", "button");
      await row.focus();
      await page.keyboard.press("Enter");
      await expect(roomPage(page, "Kitchen").locator(".room-head")).toBeVisible({ timeout: 3_000 });
    });
  });
}
