import { test, expect } from "@playwright/test";
import { seedSession, stubBackend } from "./stub";

// Listen mode on the satellite sheet (docs/plans/LISTEN_MODE.md): a member sees whether the
// house hears that room, turns it off/on, and sets the room's own quiet hours. The block
// only appears once the hub's /listen/room has answered; when the listen service is down
// the sheet simply does not show it.
test.describe("satellite listen mode", () => {
  test.beforeEach(async ({ context, page }) => {
    await seedSession(context, true);
    await stubBackend(page);
  });

  test("shows the room's state, writes on/off and quiet hours, and can hand the hours back to the house", async ({ page }) => {
    let room: any = { zone: "Living Room", house_on: true, on: true, quiet: [21, 8], own_quiet: false, house_quiet: [21, 8], why: null, satellite: true };
    const posts: any[] = [];
    await page.route("**/listen/room**", async (route) => {
      const req = route.request();
      if (req.method() === "POST") {
        const b = req.postDataJSON(); posts.push(b);
        if (typeof b.on === "boolean") room = { ...room, on: b.on, why: b.on ? null : "room_off" };
        if (b.quiet === null) room = { ...room, quiet: room.house_quiet, own_quiet: false };
        else if (Array.isArray(b.quiet)) room = { ...room, quiet: b.quiet, own_quiet: true };
      }
      await route.fulfill({ json: room });
    });

    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    await page.locator("#tile-dev-sat .tile-edit.iconoir-more-horiz").click();
    const sheet = page.locator(".edit-container");
    const listen = sheet.locator(".form-group", { hasText: "Escuchar el cuarto" });
    const hours = sheet.locator(".form-group", { hasText: "Horas de silencio" });

    await expect(listen).toContainText("Escuchando. Solo habla cuando ayuda.");
    await expect(listen.locator(".toggle-button.active")).toHaveText("Encendido");
    await expect(hours).toContainText("Igual que la casa: de 21:00 a 08:00.");
    await expect(hours.locator(".listen-same")).toHaveCount(0);
    await page.screenshot({ path: "tests/visual/__shots__/listen-mode-sheet.png" });

    // Off: one write, the note says why the room is closed.
    await listen.locator(".toggle-button", { hasText: "Apagado" }).click();
    await expect(listen).toContainText("La casa no está escuchando este cuarto.");
    await expect(listen.locator(".toggle-button.active")).toHaveText("Apagado");
    expect(posts.at(-1)).toMatchObject({ on: false });

    // This room's own quiet hours: changing "from" keeps "to".
    await hours.locator("select").first().selectOption("19");
    await expect(hours).toContainText("De 19:00 a 08:00 no habla por su cuenta y el micrófono se cierra en este cuarto.");
    expect(posts.at(-1)).toMatchObject({ quiet: [19, 8] });
    await hours.locator("select").nth(1).selectOption("9");
    await expect(hours).toContainText("De 19:00 a 09:00 no habla por su cuenta y el micrófono se cierra en este cuarto.");
    expect(posts.at(-1)).toMatchObject({ quiet: [19, 9] });

    // Back to the house's hours.
    await hours.locator(".listen-same").click();
    await expect(hours).toContainText("Igual que la casa: de 21:00 a 08:00.");
    expect(posts.at(-1)).toMatchObject({ quiet: null });

    // The row fits a phone: no sideways scroll inside the sheet.
    await page.setViewportSize({ width: 390, height: 800 });
    const over = await sheet.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over).toBeLessThanOrEqual(1);
    await page.screenshot({ path: "tests/visual/__shots__/listen-mode-sheet-mobile.png" });
  });

  test("with the listen service down the sheet has no listen block", async ({ page }) => {
    await page.route("**/listen/room**", (route) => route.fulfill({ status: 502, json: { error: "listen service unreachable" } }));
    await page.goto("/");
    await page.waitForSelector("#devices .device-tile", { timeout: 30_000 });
    await page.locator("#tile-dev-sat .tile-edit.iconoir-more-horiz").click();
    await expect(page.locator(".edit-container .form-group", { has: page.locator("label", { hasText: /^Micrófono$/ }) })).toBeVisible();
    await expect(page.locator(".edit-container .form-group", { hasText: "Escuchar el cuarto" })).toHaveCount(0);
  });
});
