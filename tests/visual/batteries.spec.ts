import { test, expect } from "@playwright/test";
import { seedSession, stubBackend } from "./stub";
import { gotoHome } from "./nav";

// «Baterías» (owner, «Más → Avanzado»): one card per battery board from the hub's /battery-report, flagged first;
// a day/night chart of the last days, and a month table once there is more than one month.
const iso = (d: string, hm: string) => new Date(`${d}T${hm}:00-06:00`).toISOString();
function week(start: string, n: number, gain: number, drain: number) {
  const days = [], nights = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(`${start}T12:00:00-06:00`); d.setDate(d.getDate() + i);
    const date = d.toISOString().slice(0, 10);
    days.push({ date, sunrise: iso(date, "07:07"), sunset: iso(date, "18:02"), dawnMv: 3800, duskMv: 3800 + gain * 3, gainPct: gain + (i % 3) - 1, endedFull: false });
    nights.push({ from: iso(date, "18:47"), to: iso(date, "07:07"), hours: 12.3, drainPct: drain });
  }
  return { days, nights };
}
const now = new Date().toISOString();
const board = (b: any) => ({ node: `${b.board}-climate`, flag: false, months: [], daysWithoutSun: null, avg: null, cycles: 0, ...b });
const report = (days: number) => ({
  ok: true, days, flagged: ["bbbbbbbbbbbb"],
  boards: [
    board({ board: "bbbbbbbbbbbb", zone: "jardin", verdict: "short", flag: true, cycles: 9, now: { mv: 3772, pct: 41.2, at: now }, wakeS: 3600, wantS: 120, wantWhy: "running",
      avg: { dayGainPct: 2, nightDrainPct: 6.5, nightPctPerHour: 0.53, netPct: -4.5 }, daysWithoutSun: 3.1,
      months: days > 30 ? [{ month: "2026-11", cycles: 20, dayGainPct: 7, nightDrainPct: 6, netPct: 1, daysFull: 2 }, { month: "2026-12", cycles: 9, dayGainPct: 2, nightDrainPct: 6.5, netPct: -4.5, daysFull: 0 }]
        : [{ month: "2026-12", cycles: 9, dayGainPct: 2, nightDrainPct: 6.5, netPct: -4.5, daysFull: 0 }],
      ...week("2026-11-29", 10, 2, 6.5) }),
    board({ board: "aaaaaaaaaaaa", zone: "patio", verdict: "ok", cycles: 9, now: { mv: 4160, pct: 100, at: now }, wakeS: 1800, wantS: 1800, wantWhy: "free",
      avg: { dayGainPct: 9, nightDrainPct: 5, nightPctPerHour: 0.4, netPct: 4 }, daysWithoutSun: 10.2,
      months: [{ month: "2026-12", cycles: 9, dayGainPct: 9, nightDrainPct: 5, netPct: 4, daysFull: 6 }], ...week("2026-11-29", 10, 9, 5) }),
    board({ board: "2c07f029dac8", zone: null, verdict: "learning", now: { mv: 3884, pct: 71.8, at: now }, days: [], nights: [] }),
  ],
});

for (const vp of [{ tag: "desktop", width: 1280, height: 900 }, { tag: "mobile", width: 390, height: 844 }]) {
  test(`baterías ${vp.tag}`, async ({ context, page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await seedSession(context, true);
    await stubBackend(page);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const asked: number[] = [];
    await page.route("**/battery-report?*", (r) => {
      const days = Number(new URL(r.request().url()).searchParams.get("days"));
      asked.push(days);
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(report(days)) });
    });
    await gotoHome(page);
    await page.locator("#nav-bar .menu-item:not(.nav-refresh)", { hasText: "Más" }).first().click();
    await page.locator(".more-view .more-row", { hasText: "Baterías" }).click();
    await page.waitForSelector("#batteries .bat-card");

    const cards = page.locator("#batteries .bat-card");
    await expect(cards).toHaveCount(3);
    await expect(cards.locator(".bat-room")).toHaveText(["Jardin", "Patio", "Sin cuarto"]);
    await expect(cards.nth(0).locator(".bat-pill")).toHaveText("Le falta sol");
    await expect(cards.nth(0)).toHaveClass(/bad/);
    await expect(cards.nth(0).locator(".bat-say")).toContainText("le falta 5% al día");
    await expect(cards.nth(0).locator(".bat-now-value")).toHaveText("41%");
    await expect(cards.nth(0).locator(".bat-now-value i")).toHaveClass(/iconoir-battery-50/);
    await expect(cards.nth(1).locator(".bat-now-value i")).toHaveClass(/iconoir-battery-full/);
    // The interval each board set itself from its cell.
    await expect(cards.nth(0).locator(".bat-heard")).toContainText("despierta cada 1 h");
    await expect(cards.nth(1).locator(".bat-heard")).toContainText("despierta cada 30 min");
    await expect(cards.nth(2).locator(".bat-heard")).not.toContainText("despierta");
    // What the hub asks of it and why; the cell's limit only when it is the one holding it back.
    await expect(cards.nth(0).locator(".bat-wake")).toHaveText("Se le pide cada 2 min: una regla usa sus lecturas y lo que controla está encendido. Su pila alcanza para cada 1 h.");
    await expect(cards.nth(1).locator(".bat-wake")).toHaveText("Se le pide cada 30 min: ninguna regla usa sus lecturas.");
    await expect(cards.nth(2).locator(".bat-wake")).toHaveCount(0);
    await expect(cards.nth(0).locator(".bat-stat-value")).toHaveText(["+2%", "−7%", "−5%", "3 días"]);
    await expect(cards.nth(0).locator(".bat-col")).toHaveCount(10);
    await expect(cards.nth(0).locator(".bat-slot.night .bat-mark.down")).toHaveCount(10);
    await expect(cards.nth(1).locator(".bat-say")).toHaveText("Termina lleno 6 de 9 días: le sobra sol.");
    await expect(cards.nth(2).locator(".bat-pill")).toHaveText("Midiendo");
    await expect(cards.nth(2).locator(".bat-chart")).toHaveCount(0);
    await expect(cards.nth(0).locator(".bat-months")).toHaveCount(0);
    await page.waitForTimeout(800); // the panels' entrance
    await page.screenshot({ path: `test-results/batteries-${vp.tag}.png`, fullPage: true });

    // A year: the month table appears.
    await page.locator("#batteries .bat-range", { hasText: "1 año" }).click();
    await expect(cards.nth(0).locator(".bat-months tbody tr")).toHaveCount(2);
    expect(asked).toEqual([7, 365]);
    expect(errors).toEqual([]);
  });
}
