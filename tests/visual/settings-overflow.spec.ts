import { test, expect, Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";
import { seedSession, stubBackend } from "./stub";
import { openMenu, waitHome } from "./nav";

// The Settings view must never be wider than the viewport: long names and emails in the household
// roster wrap instead of pushing the page sideways.

const OUT = path.resolve("/opt/home-hub-free/designs/dashboard-redesign/screens", process.env.SHOT_LABEL || "overflow");
fs.mkdirSync(OUT, { recursive: true });

async function gotoSettings(page: Page) {
  await page.goto("/");
  await waitHome(page);
  await openMenu(page, "Ajustes");
  await page.waitForSelector(".settings-view", { timeout: 20_000 });
  // The household roster is the long-content region.
  await page.waitForSelector(".household-row, .panel-row", { timeout: 20_000 });
  await page.waitForTimeout(400);
}

for (const vp of [
  { tag: "desktop", width: 1280, height: 800 },
  { tag: "mobile", width: 390, height: 844 },
]) {
  test.describe(vp.tag, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test.beforeEach(async ({ context, page }) => {
      await seedSession(context, true);
      await stubBackend(page);
    });

    test(`settings has no horizontal overflow (${vp.tag})`, async ({ page }) => {
      await gotoSettings(page);
      await page.screenshot({ path: path.join(OUT, `settings-${vp.tag}.png`), fullPage: true });

      // The page may not *scroll* (an ancestor clips overflow-x), yet the content
      // box can still be wider than the viewport and bleed off both edges. Assert
      // no element in the settings view crosses the viewport's left/right edges.
      const bleed = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const worst: { sel: string; left: number; right: number; w: number } = { sel: "", left: 0, right: 0, w: 0 };
        document.querySelectorAll<HTMLElement>(".settings-view, .settings-view *").forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0) return;
          if ((r.left < -0.5 || r.right > vw + 0.5) && r.width > worst.w) {
            const cls = el.className?.toString().trim().split(/\s+/)[0] || "";
            worst.sel = `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}`;
            worst.left = Math.round(r.left);
            worst.right = Math.round(r.right);
            worst.w = Math.round(r.width);
          }
        });
        return { vw, worst };
      });
      expect(
        bleed.worst.w,
        `${bleed.worst.sel} bleeds past the ${bleed.vw}px viewport (left ${bleed.worst.left}, right ${bleed.worst.right}, width ${bleed.worst.w})`,
      ).toBe(0);
    });
  });
}
