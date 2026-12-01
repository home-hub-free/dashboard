import { expect, Locator, Page } from "@playwright/test";

/**
 * Shared navigation for the specs — the ONE place that knows how the app is laid out:
 *
 *  - The bar has three tabs for the family, Casa · Agenda · Más, and a fourth for the house's owner,
 *    Gemma (the agent harness), between Agenda and Más. «Listas», «Rutinas» and «Ajustes»
 *    are rows of the «Más» screen (its `.more-row`s, in that order); while one is open the
 *    «Más» tab stays lit.
 *  - Home («Casa») is a list of room rows (`.casa-row`, id `row-<zone>`) plus ONE open
 *    room (`.zone-section:not(.collapsed)`). At >= 900px the first room opens by itself
 *    beside the list; below that the screen is the list until a row is tapped. A tile or
 *    sensor chip exists in the DOM only while its room is the open one.
 */

/** Screens that live under «Más», and the row that opens each. */
const UNDER_MORE: Record<string, number> = { Listas: 0, Rutinas: 1, Ajustes: 2 };

/** A bar tab by its visible name (the refresh/connection item is not a tab). */
export function navTab(page: Page, name: string): Locator {
  return page.locator("#nav-bar .menu-item:not(.nav-refresh)", { hasText: name }).first();
}

/** Open a screen by the name the family reads: a bar tab, or a row under «Más». */
export async function openMenu(page: Page, name: string) {
  const row = UNDER_MORE[name];
  if (row === undefined) {
    await navTab(page, name).click();
    return;
  }
  await navTab(page, "Más").click();
  const target = page.locator(".more-view .more-row").nth(row);
  await expect(target.locator(".more-name")).toHaveText(name);
  await target.click();
}

/** Home has rendered: the room list is there (true at every viewport width). */
export async function waitHome(page: Page) {
  await page.waitForSelector("#devices .casa-row", { timeout: 30_000 });
}

export async function gotoHome(page: Page) {
  await page.goto("/");
  await waitHome(page);
}

/** A room's row in the list. Zone keys are raw zone strings ("Living Room"), so the
 * id needs an attribute selector. */
export function roomRow(page: Page, zone: string): Locator {
  return page.locator(`#devices .casa-row[id="row-${zone}"]`);
}

/** The open room's section (only the open one carries tiles and chips). */
export function roomPage(page: Page, zone: string): Locator {
  return page.locator(`#devices .zone-section[id="zsec-${zone}"]:not(.collapsed)`);
}

/** Open a room by its zone key and wait until it is the open one. A room that is
 * already open (the first one, on a wide screen) is left as it is. */
export async function openRoom(page: Page, zone: string): Promise<Locator> {
  const room = roomPage(page, zone);
  if (!(await room.locator(".room-head").count())) {
    const row = roomRow(page, zone);
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.click();
  }
  await expect(room.locator(".room-head")).toBeVisible();
  return room;
}

/** Load Home and open one room — the usual first step of a tile/chip test. */
export async function gotoRoom(page: Page, zone: string): Promise<Locator> {
  await gotoHome(page);
  return openRoom(page, zone);
}
