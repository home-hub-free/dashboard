import { test, expect } from "@playwright/test";
import * as path from "path";
import { seedSession, stubBackend } from "./stub";
import { gotoHome } from "./nav";

// «Patrones» (owner only, docs/plans/PATTERNS.md): the groups, the evidence dots, the words, and «Descartar».
// Screenshots go to SHOT_DIR when it is set.
const marks = (...hits: boolean[]) => hits.map((hit, i) => ({ day: `2026-11-${10 + i}`, hit }));
const base = { source: "hand", value: null, zone: null, person: null, rhythm: "weekdays", from: "06:50", to: "07:20", flag: null, text: null, guess: false, state: "live", name: null, person_name: null, handled: null };
const patterns = [
  { ...base, id: 1, kind: "device", value: true, zone: "sala", name: "Lámpara", hits: 7, chances: 8, marks: marks(true, true, true, false, true, true, true, true), flag: "undoes_rule" },
  { ...base, id: 2, kind: "person", source: "cameras", person: "u1", person_name: "David", zone: "cocina", rhythm: "weekly:6,0", from: "08:30", to: "09:30", hits: 6, chances: 8, marks: marks(true, false, true, true, true, false, true, true) },
  { ...base, id: 3, kind: "person", source: "talk", rhythm: "weekly:2", from: null, to: null, guess: true, text: "Sacar la basura", hits: 0, chances: 0, marks: [] },
  { ...base, id: 4, kind: "room", source: "rooms", zone: "cocina", rhythm: "daily/2", hits: 9, chances: 10, marks: marks(true, true, true, true, true, true, true, true, true, false), handled: { by: "rule", id: 3 } },
  { ...base, id: 5, kind: "device", value: false, name: "Aire", rhythm: "weekly:1,3", hits: 6, chances: 8, marks: marks(true, true, false, true, true, false, true, true), state: "dismissed" },
];

for (const vp of [{ tag: "desktop", width: 1280, height: 800 }, { tag: "mobile", width: 390, height: 844 }]) {
  test(`patrones ${vp.tag}`, async ({ context, page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await seedSession(context, true);
    await stubBackend(page);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    let dismissed = 0;
    await page.route("**/patterns", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ patterns, open: [], score: { day: "2026-12-05", right: 14, of: 17 } }) }));
    await page.route("**/patterns/*/dismiss", (r) => { dismissed++; return r.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
    await gotoHome(page);
    await page.locator("#nav-bar .menu-item:not(.nav-refresh)", { hasText: "Más" }).first().click();
    await page.locator(".more-view .more-row", { hasText: "Patrones" }).click();
    await page.waitForSelector("#patterns .pat-row");
    await expect(page.locator("#patterns .pat-score")).toHaveText("Anoche acertó 14 de 17 predicciones");
    await expect(page.locator("#patterns .pat-row")).toHaveCount(5);
    await expect(page.locator("#patterns .pat-name").nth(0)).toHaveText("Lámpara: se prende a mano");
    await expect(page.locator("#patterns .pat-when").nth(1)).toHaveText("fines de semana, 08:30 a 09:30");
    await expect(page.locator("#patterns .pat-when").nth(2)).toHaveText("los martes · de la plática");
    await expect(page.locator("#patterns .pat-when").nth(3)).toHaveText("cada 2 días, 06:50 a 07:20");
    await expect(page.locator("#patterns .pat-when").nth(4)).toHaveText("lunes y miércoles, 06:50 a 07:20");
    await expect(page.locator("#patterns .pat-row").nth(0).locator(".pat-dot.hit")).toHaveCount(7);
    await expect(page.locator("#patterns .pat-handled")).toHaveText("hay una regla");
    await expect(page.locator("#patterns .pat-guess")).toHaveText("suposición: falta un sí");
    await expect(page.locator("#patterns .pat-warn")).toHaveCount(1);
    // filter: Cuarto keeps only the room pattern
    await page.locator("#patterns .pat-filter", { hasText: "Cuarto" }).click();
    await expect(page.locator("#patterns .pat-row")).toHaveCount(1);
    await page.locator("#patterns .pat-filter", { hasText: "Cuarto" }).click();
    await expect(page.locator("#patterns .pat-row")).toHaveCount(5);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `patrones-${vp.tag}.png`), fullPage: true });
    await page.locator("#patterns .pat-dismiss").first().click();
    await expect(page.locator("#patterns .pat-group.dismissed .pat-row")).toHaveCount(2);
    expect(dismissed).toBe(1);
    expect(errors).toEqual([]);
  });
}
