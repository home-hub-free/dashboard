import { test, expect } from "@playwright/test";
import { seedSession, stubBackend } from "./stub";
import { gotoHome, openMenu } from "./nav";

// Who is home (the hub's /home, server/src/home/): the owner's «Presencia» page (each paired phone's silences on a
// day-by-day track), and in Ajustes the member's own «Tu teléfono» block (paired once, from the phone) plus the
// «En casa / Fuera» chip on each family row.
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const gap = (fromMin: number, minutes: number, seenInside = false) => ({ from: ago(fromMin), to: ago(fromMin - minutes), seconds: minutes * 60, seenInside });
const home = (paired: boolean) => ({
  house: "occupied", since: ago(40), stays: null, awayAfterS: 600,
  members: [
    { id: "u1", name: "David", where: paired ? "home" : "unknown", since: ago(40), phone: paired ? { label: "iPhone", pairedAt: ago(9000), lastAnswer: ago(0), repair: false } : null },
    { id: "u2", name: "Sam", where: "away", since: ago(125), phone: { label: "Android", pairedAt: ago(9000), lastAnswer: ago(135), repair: false } },
    { id: "u3", name: "Alejandra Domínguez Cortés", where: "home", since: ago(600), phone: { label: "iPhone", pairedAt: ago(9000), lastAnswer: ago(0), repair: false } },
    { id: "u4", name: "Leo", where: "unknown", since: ago(600), phone: null },
  ],
});
const record = (days: number) => ({
  ok: true, days, awayAfterS: 600,
  phones: [
    { user: "u1", name: "David", label: "iPhone", pairedAt: ago(9000), lastAnswer: ago(0), blips: 3, longestBlipS: 180, outs: 2, wrongAways: 0,
      gaps: [gap(3000, 3), gap(2700, 240), gap(1500, 2), gap(1300, 95), gap(300, 1)] },
    { user: "u2", name: "Sam", label: "Android", pairedAt: ago(9000), lastAnswer: ago(135), blips: 1, longestBlipS: 480, outs: 2, wrongAways: 0,
      gaps: [gap(4000, 8), gap(2000, 300), { from: ago(135), to: null, seconds: 135 * 60, seenInside: false }] },
    { user: "u3", name: "Alejandra Domínguez Cortés", label: "iPhone", pairedAt: ago(9000), lastAnswer: ago(0), blips: 0, longestBlipS: 0, outs: 2, wrongAways: 1,
      gaps: [gap(2500, 200), gap(900, 45, true)] },
  ],
});
const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

for (const vp of [{ tag: "desktop", width: 1280, height: 900 }, { tag: "mobile", width: 390, height: 844 }]) {
  test(`presencia ${vp.tag}`, async ({ context, page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await seedSession(context, true);
    await stubBackend(page);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.route("**/api/home", (r) => r.fulfill(json({ ok: true, watching: true, home: home(true) })));
    await page.route("**/api/home/record?*", (r) => r.fulfill(json(record(Number(new URL(r.request().url()).searchParams.get("days"))))));
    await gotoHome(page);
    await page.locator("#nav-bar .menu-item:not(.nav-refresh)", { hasText: "Más" }).first().click();
    await page.locator(".more-view .more-row", { hasText: "Presencia" }).click();
    await page.waitForSelector("#presence .pres-card");

    const cards = page.locator("#presence .pres-card");
    await expect(cards).toHaveCount(4);
    await expect(page.locator("#presence .pres-house .pres-pill")).toHaveText("Hay alguien en casa");
    await expect(cards.nth(0).locator(".pres-pill")).toHaveText("En casa");
    await expect(cards.nth(1).locator(".pres-pill")).toContainText("Fuera desde");
    await expect(cards.nth(3).locator(".pres-pill")).toHaveText("Sin datos");
    await expect(cards.nth(0).locator(".pres-say")).toHaveText("En 7 días su teléfono tardó en contestar 3 veces, lo más 3 min. La espera de 10 min antes de contar que salió alcanza.");
    await expect(cards.nth(1).locator(".pres-say")).toContainText("queda justa");
    await expect(cards.nth(2).locator(".pres-say")).toContainText("se quedó callado una vez mientras la casa veía a esta persona adentro");
    await expect(cards.nth(3).locator(".pres-say")).toContainText("Sin teléfono vinculado");
    await expect(cards.nth(0).locator(".pres-stat-value")).toHaveText(["3", "3 min", "2", "0"]);
    await expect(cards.nth(0).locator(".pres-day:not(.pres-axis)")).toHaveCount(7);
    await expect(cards.nth(2).locator(".pres-seg.wrong")).toHaveCount(1);
    await expect(cards.nth(3).locator(".pres-chart")).toHaveCount(0);
    // A mark never leaves its track, and the page never scrolls sideways.
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
    await page.waitForTimeout(800); // the panels' entrance
    await page.screenshot({ path: `test-results/presence-${vp.tag}.png`, fullPage: true });

    await page.locator("#presence .pres-range", { hasText: "14 días" }).click();
    await expect(cards.nth(0).locator(".pres-day:not(.pres-axis)")).toHaveCount(14);
    expect(errors).toEqual([]);
  });
}

test.describe("tu teléfono", () => {
  test.use({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" });

  test("a member pairs their phone once, from the phone", async ({ context, page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedSession(context, true);
    await stubBackend(page);
    let paired = false;
    await page.route("**/api/home", (r) => r.fulfill(json({ ok: true, watching: true, home: home(paired) })));
    await page.route("**/api/home/phone", (r) => { paired = r.request().method() === "POST"; return r.fulfill(json({ ok: true, home: home(paired) })); });
    await gotoHome(page);
    await openMenu(page, "Ajustes");
    const block = page.locator("#set-phone");
    await expect(block.locator(".voice-id-count")).toHaveText("Sin vincular");
    await expect(block.locator(".voice-id-hint")).toContainText("Se hace una sola vez");
    await block.locator("button", { hasText: "Este es mi teléfono" }).dispatchEvent("mouseup");
    await expect(block.locator(".voice-id-count")).toHaveText("Vinculado · iPhone");
    await expect(block.locator(".voice-id-msg")).toContainText("«Fija»");
    await expect(block.locator("button", { hasText: "Este es mi teléfono" })).toHaveCount(0);
    // Each family row says where its member is; a member the house cannot place has no chip.
    const rows = page.locator("#set-household .household-row");
    await expect(rows.nth(0).locator(".household-where")).toHaveText("En casa");
    await expect(rows.nth(1).locator(".household-where")).toContainText("Fuera desde");
    await expect(rows.nth(3).locator(".household-where")).toHaveCount(0);
    await block.scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/presence-phone.png" });
    await page.locator("#set-household").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/presence-family.png" });
  });
});

test("on a computer the phone block says where to pair, and offers no button", async ({ context, page }) => {
  await seedSession(context, true);
  await stubBackend(page);
  await page.route("**/api/home", (r) => r.fulfill(json({ ok: true, watching: true, home: home(false) })));
  await gotoHome(page);
  await openMenu(page, "Ajustes");
  await expect(page.locator("#set-phone .voice-id-hint")).toContainText("Abre este panel en tu teléfono");
  await expect(page.locator("#set-phone button")).toHaveCount(0);
});
