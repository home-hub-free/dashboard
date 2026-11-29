import { test, expect, Page } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";
import { seedSession, stubBackend } from "./stub";

// Face review — the "Is this you?" swipeable card stack (Settings → People).
// The queue is confidence-tiered by the vision-service: sure matches auto-merge
// (healed), "probably them" cards are addressed to one member, "no idea" cards go
// to everyone. ANY member answers EVERY card (mine first, other members' last).
//
// "Stable CTAs" (2acb13f): one action row on every card, slots decided by the
// ROSTER — «No sé» · «Soy yo» · the next two members in roster order · the card's
// named-guest candidate last. The per-card ranking only moves the highlight
// (.review-likely + score). Gestures are tier-independent: right = the highlighted
// answer, left = «no sé» (a defer, nothing recorded). A deliberate "not them" is the
// quiet «No es …» button, the only thing that POSTs a reject.

const OUT = path.resolve(
  process.env.SHOT_DIR ||
    "/tmp/claude-1000/-opt-home-hub-free/d1de58a0-08fc-4638-b2a7-6636fc7bc843/scratchpad/face-review"
);
fs.mkdirSync(OUT, { recursive: true });

const reviewQueue = {
  queue: [
    {
      // A legacy two-person crop: face_box marks WHICH face the question is about
      // (the right-hand one) — the card rings it and dims the rest.
      guest_id: "guest:5", label: "Person 5", sightings: 9,
      first_seen: "2026-07-01 08:11:02", last_seen: "2026-07-03 09:41:22",
      has_thumb: true, thumb: "faces/thumb/guest:5",
      face_box: [0.58, 0.18, 0.2, 0.3],
      tier: "suggest",
      suggested: { kind: "member", id: "u1", name: "David", score: 0.41 },
      // The service always sends its top-2 ranked identities (gallery.py
      // review_queue); the suggestion, when there is one, is the first.
      candidates: [
        { kind: "member", id: "u1", name: "David", score: 0.41 },
        { kind: "member", id: "u2", name: "Sam", score: 0.22 },
      ],
      rejected_user_ids: [],
    },
    {
      guest_id: "guest:6", label: "Person 6", sightings: 4,
      first_seen: "2026-07-02 19:03:10", last_seen: "2026-07-03 07:15:40",
      has_thumb: true, thumb: "faces/thumb/guest:6", face_box: null,
      tier: "suggest",
      suggested: { kind: "member", id: "u2", name: "Sam", score: 0.33 }, // looks like Sam → sorted last for David
      candidates: [{ kind: "member", id: "u2", name: "Sam", score: 0.33 }],
      rejected_user_ids: [],
    },
    {
      // A re-appearance of an already-NAMED guest → "Is this Abuela?" (anyone can
      // confirm; yes = merge, so she stops respawning as new Person N cards).
      guest_id: "guest:9", label: "Person 9", sightings: 2,
      first_seen: "2026-07-03 08:00:00", last_seen: "2026-07-03 09:00:00",
      has_thumb: true, thumb: "faces/thumb/guest:9", face_box: [0.3, 0.2, 0.4, 0.5],
      tier: "suggest",
      suggested: { kind: "guest", id: "guest:2", name: "Abuela", score: 0.52 },
      candidates: [
        { kind: "guest", id: "guest:2", name: "Abuela", score: 0.52 },
        { kind: "member", id: "u1", name: "David", score: 0.2 },
      ],
      rejected_user_ids: [],
    },
    {
      // A very tall full-body crop where the detector found NO face at all: contain
      // rendering still shows the whole image, and the card says so honestly
      // (no_face) instead of asking an unanswerable "who is this?".
      guest_id: "guest:7", label: "Person 7", sightings: 3,
      first_seen: "2026-07-02 12:40:00", last_seen: "2026-07-02 21:20:05",
      has_thumb: true, thumb: "faces/thumb/guest:7", face_box: null, no_face: true,
      // Nothing clears the suggest bar, but the best guesses still ride along:
      // Sam's slot gets the highlight, Abuela gets the guest slot.
      tier: "unknown", suggested: null,
      candidates: [
        { kind: "member", id: "u2", name: "Sam", score: 0.18 },
        { kind: "guest", id: "guest:2", name: "Abuela", score: 0.12 },
      ],
      rejected_user_ids: [],
    },
    {
      guest_id: "guest:8", label: "Person 8", sightings: 3,
      has_thumb: false, thumb: null, face_box: null,
      first_seen: "2026-07-03 06:02:31", last_seen: "2026-07-03 06:04:12",
      tier: "unknown", suggested: null, candidates: [], rejected_user_ids: [],
    },
  ],
  healed: [{ guest_id: "guest:4", user_id: "u1", name: "David", score: 0.71 }],
};

const people = {
  people: [
    { id: "u1", label: "David", name: "David", class: "household", samples: 3, has_thumb: true, named: true },
    { id: "guest:2", label: "Abuela", name: "Abuela", class: "guest", sightings: 12, last_seen: "2026-07-03 09:00:00", recurring: true, has_thumb: true, named: true },
    { id: "guest:5", label: "Person 5", name: null, class: "guest", sightings: 9, last_seen: "2026-07-03 09:41:22", recurring: true, has_thumb: true, named: false },
    { id: "guest:7", label: "Person 7", name: null, class: "guest", sightings: 3, last_seen: "2026-07-02 21:20:05", recurring: true, has_thumb: true, named: false },
  ],
};

// SVG stand-ins shaped like the real problem cases: guest:5 = a wide two-person
// frame (face_box picks the right person), guest:7 = a very tall full-body crop
// (face tiny at the top — cover styling used to cut it off), others generic.
function thumbSvg(id: string): string {
  const hue = (id.split(":").pop()!.charCodeAt(0) * 47) % 360;
  if (id === "guest:5") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="300">
      <rect width="440" height="300" fill="hsl(${hue},25%,20%)"/>
      <circle cx="130" cy="110" r="44" fill="hsl(${hue},30%,50%)"/>
      <ellipse cx="130" cy="240" rx="80" ry="70" fill="hsl(${hue},30%,50%)"/>
      <circle cx="300" cy="99" r="44" fill="hsl(${(hue + 90) % 360},35%,55%)"/>
      <ellipse cx="300" cy="235" rx="80" ry="70" fill="hsl(${(hue + 90) % 360},35%,55%)"/>
      <text x="220" y="290" font-family="sans-serif" font-size="20" fill="#fff" text-anchor="middle">${id} (two faces)</text>
    </svg>`;
  }
  if (id === "guest:7") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="140" height="420">
      <rect width="140" height="420" fill="hsl(${hue},25%,20%)"/>
      <circle cx="70" cy="42" r="26" fill="hsl(${hue},35%,55%)"/>
      <rect x="30" y="76" width="80" height="250" rx="24" fill="hsl(${hue},35%,45%)"/>
      <text x="70" y="405" font-family="sans-serif" font-size="18" fill="#fff" text-anchor="middle">${id}</text>
    </svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="360">
    <rect width="360" height="360" fill="hsl(${hue},30%,22%)"/>
    <circle cx="180" cy="140" r="64" fill="hsl(${hue},35%,55%)"/>
    <ellipse cx="180" cy="300" rx="110" ry="80" fill="hsl(${hue},35%,55%)"/>
    <text x="180" y="348" font-family="sans-serif" font-size="24" fill="#fff" text-anchor="middle">${id}</text>
  </svg>`;
}

async function stubVision(page: Page, posted: string[]) {
  await page.route("**/vision/faces/profiles", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ profiles: [{ user_id: "u1", samples: 3 }] }) }));
  await page.route("**/vision/people", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(people) }));
  await page.route("**/vision/people/review", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(reviewQueue) }));
  await page.route("**/vision/faces/thumb/**", (r) => {
    const id = decodeURIComponent(r.request().url().split("/thumb/")[1]);
    return r.fulfill({ status: 200, contentType: "image/svg+xml", body: thumbSvg(id) });
  });
  await page.route("**/vision/guests/**", (r) => {
    const req = r.request();
    posted.push(`${req.method()} ${decodeURIComponent(new URL(req.url()).pathname)}${req.postData() ? " " + req.postData() : ""}`);
    return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
}

async function gotoSettings(page: Page) {
  await page.route("**/calendar/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: false }) }));
  await page.goto("/");
  await page.locator(".menu-item", { hasText: "Ajustes" }).first().click();
  await page.waitForSelector(".settings-view", { timeout: 20_000 });
}

for (const vp of [
  { tag: "desktop", width: 1280, height: 800 },
  { tag: "mobile", width: 390, height: 844 },
]) {
  test.describe(vp.tag, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test(`face review flow (${vp.tag})`, async ({ context, page }) => {
      const posted: string[] = [];
      await seedSession(context, true);
      await stubBackend(page);
      await stubVision(page, posted);
      await gotoSettings(page);

      // The old per-row labeling controls are gone — the review flow owns naming.
      await expect(page.locator(".person-actions input")).toHaveCount(0);
      await expect(page.locator(".person-actions select")).toHaveCount(0);
      await expect(page.locator(".person-actions .btn-quiet").first()).toBeVisible(); // Forget

      // Banner: ALL 5 cards are reviewable by any member (mine first, Sam's last —
      // guests never log in, so the household clears the whole queue), 1 healed.
      const banner = page.locator(".review-banner");
      await expect(banner).toBeVisible();
      await expect(banner).toContainText("5 caras por revisar");
      await expect(banner).toContainText("1 se reconoció sola");
      await expect(banner).toContainText("1 se parece a alguien más de la familia. Puedes contestar tú.");
      await banner.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(OUT, `banner-${vp.tag}.png`) });

      // Card 1/5 — suggest tier addressed to me (self-identification first).
      await banner.getByRole("button", { name: /Revisar/ }).click();
      const overlay = page.locator(".review-overlay");
      await expect(overlay).toBeVisible();
      // The nav is a fixed sibling of #main-content (its own stacking context), so
      // the overlay can't out-z-index it — it must be hidden for the overlay's
      // lifetime (body.face-viewer-open) or the phone bottom bar paints over the CTAs.
      await expect(page.locator("#nav-bar")).toBeHidden();
      await expect(overlay.locator(".review-progress")).toHaveText("1 / 5");
      await expect(overlay.locator(".review-question")).toContainText("¿Eres tú, David?");
      await expect(overlay.locator(".review-score")).toContainText("41% de parecido");

      // Stable CTAs: the action row is the ROSTER (me, then the next two members in
      // roster order — the 4th member, Leo, is reached through the picker), and the
      // ranking only moves the highlight + score onto a slot.
      const slots = overlay.locator(".review-actions button");
      const likely = overlay.locator(".review-actions .review-likely");
      const norm = async () =>
        (await slots.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
      expect(await norm()).toEqual(["No sé", "Soy yo 41%", "Es Sam", "Es Alejandra Domínguez Cortés"]);
      await expect(likely).toHaveCount(1);
      await expect(likely).toContainText("Soy yo");
      await expect(overlay.locator(".review-swipe-hint")).toHaveText(
        "Desliza a la derecha = soy yo · a la izquierda = no sé");
      // The deliberate "not them" lives in the quiet row, not the main one.
      await expect(overlay.locator(".review-alt").getByRole("button", { name: "No soy yo" })).toBeVisible();

      // Two faces in the crop → the ring marks THE face in question (the
      // right-hand person, per face_box) and the caption says so.
      const ring = overlay.locator(".review-face-ring");
      await expect(ring).toBeVisible();
      await expect(overlay.locator(".review-ring-hint")).toHaveText("La pregunta es por la cara resaltada");
      const ib = (await overlay.locator("img.review-card-img").boundingBox())!;
      const rb = (await ring.boundingBox())!;
      expect(rb.x + rb.width / 2).toBeGreaterThan(ib.x + ib.width / 2); // over the right-hand face
      expect(rb.y).toBeGreaterThanOrEqual(ib.y);
      expect(rb.y + rb.height).toBeLessThanOrEqual(ib.y + ib.height + 1);
      await page.waitForTimeout(250); // let the thumb render
      await page.screenshot({ path: path.join(OUT, `card-suggest-${vp.tag}.png`) });

      // «Soy yo» → promote to u1, advance to the NAMED-GUEST card: «¿Es Abuela?».
      // The last answer stays in the header, with Undo because it was a member assign.
      await overlay.getByRole("button", { name: /^Soy yo/ }).click();
      await expect(overlay.locator(".review-progress")).toHaveText("2 / 5");
      await expect(overlay.locator(".review-trail-text")).toContainText("→ David");
      await expect(overlay.locator(".review-trail-undo")).toBeVisible();
      await expect(overlay.locator(".review-question")).toContainText("¿Es Abuela?");
      // Same row, same places; the named-guest candidate takes the LAST slot and
      // carries the highlight. Confirming merges the cluster into her.
      expect(await norm()).toEqual([
        "No sé", "Soy yo", "Es Sam", "Es Alejandra Domínguez Cortés", "Es Abuela 52%",
      ]);
      await expect(likely).toHaveCount(1);
      await expect(likely).toContainText("Es Abuela");
      await expect(overlay.locator(".review-swipe-hint")).toHaveText(
        "Desliza a la derecha = es Abuela · a la izquierda = no sé");
      await page.screenshot({ path: path.join(OUT, `card-guest-${vp.tag}.png`) });
      await overlay.getByRole("button", { name: /^Es Abuela/ }).click();

      // Card 3/5 — unknown, a very tall legacy crop: contain rendering, no located
      // face → no ring, honest no-face caption. The someone-else picker offers
      // every member AND the named guests.
      await expect(overlay.locator(".review-progress")).toHaveText("3 / 5");
      // A guest merge is not cleanly reversible → trail without Undo.
      await expect(overlay.locator(".review-trail-text")).toContainText("→ Abuela");
      await expect(overlay.locator(".review-trail-undo")).toHaveCount(0);
      await expect(overlay.locator(".review-question")).toHaveText("¿Quién es?");
      await expect(ring).toBeHidden();
      await expect(overlay.locator(".review-ring-hint")).toHaveCount(0);
      await expect(overlay.locator(".review-noface-hint")).toContainText("En esta foto no se ve bien la cara");
      // No suggestion, but the top candidate still gets the highlight on ITS slot.
      expect(await norm()).toEqual([
        "No sé", "Soy yo", "Es Sam 18%", "Es Alejandra Domínguez Cortés", "Es Abuela",
      ]);
      await expect(likely).toHaveCount(1);
      await expect(likely).toContainText("Es Sam");
      await expect(overlay.locator(".review-alt").getByRole("button", { name: /^No (soy|es)/ })).toHaveCount(0);
      await expect(overlay.locator(".review-alt option")).toContainText([
        "Es alguien más…", "David", "Sam", "Alejandra Domínguez Cortés", "Leo", "Abuela (invitado)",
      ]);
      await page.screenshot({ path: path.join(OUT, `card-unknown-${vp.tag}.png`) });

      // Keyboard: → = «soy yo» on a card with no suggestion.
      await page.keyboard.press("ArrowRight");
      await expect(overlay.locator(".review-progress")).toHaveText("4 / 5");

      // Card 4/5 (no photo captured, no candidates → no guest slot, no highlight).
      expect(await norm()).toEqual(["No sé", "Soy yo", "Es Sam", "Es Alejandra Domínguez Cortés"]);
      await expect(likely).toHaveCount(0);
      await overlay.getByRole("button", { name: /Descartar/ }).click();

      // Card 5/5 — looks like ANOTHER member: I answer for Sam (he shouldn't have
      // to log in and re-review; neither should a guest, who never will). His
      // roster slot is where it always is, now highlighted.
      await expect(overlay.locator(".review-progress")).toHaveText("5 / 5");
      await expect(overlay.locator(".review-question")).toContainText("¿Es Sam?");
      expect(await norm()).toEqual(["No sé", "Soy yo", "Es Sam 33%", "Es Alejandra Domínguez Cortés"]);
      await page.screenshot({ path: path.join(OUT, `card-member-other-${vp.tag}.png`) });
      // Dispatched, not a pointer click: on a phone the long neighbouring label
      // («Es Alejandra Domínguez Cortés») paints over this slot and steals the tap —
      // a PRODUCT bug, asserted on its own in "every slot owns its tap target" below
      // so this test keeps covering the flow itself.
      await overlay.getByRole("button", { name: /^Es Sam/ }).dispatchEvent("click");

      await expect(overlay.locator(".review-done")).toBeVisible();
      await expect(overlay.locator(".review-done-title")).toHaveText("Todo revisado");
      await page.screenshot({ path: path.join(OUT, `done-${vp.tag}.png`) });
      await overlay.getByRole("button", { name: "Listo" }).click();
      await expect(overlay).toBeHidden();
      await expect(page.locator("#nav-bar")).toBeVisible(); // nav returns with the overlay gone

      // The answers hit the right endpoints, attributed to the right identities.
      expect(posted).toEqual([
        'POST /vision/guests/guest:5/promote {"user_id":"u1","name":"David"}',
        'POST /vision/guests/guest:9/merge {"into":"guest:2"}',
        'POST /vision/guests/guest:7/promote {"user_id":"u1","name":"David"}',
        "DELETE /vision/guests/guest:8",
        'POST /vision/guests/guest:6/promote {"user_id":"u2","name":"Sam"}',
      ]);
    });

    // PRODUCT EXPECTATION (fails on mobile as of 2026-11-29 — do not "fix" it here):
    // a tap on the middle of an identity slot must land on THAT slot. The slots are
    // equal-width flex items whose labels neither wrap nor truncate, so at 390px a
    // long display name overflows its ~81px button and covers the centre of the slot
    // before it: tapping «Es Sam» promotes the face into Alejandra.
    test(`every slot owns its tap target (${vp.tag})`, async ({ context, page }) => {
      const posted: string[] = [];
      await seedSession(context, true);
      await stubBackend(page);
      await stubVision(page, posted);
      await gotoSettings(page);
      await page.locator(".review-banner").getByRole("button", { name: /Revisar/ }).click();
      const overlay = page.locator(".review-overlay");
      const covered: string[] = [];
      for (let i = 1; i <= 5; i++) {
        await expect(overlay.locator(".review-progress")).toHaveText(`${i} / 5`);
        covered.push(...(await page.evaluate((n) =>
          [...document.querySelectorAll<HTMLElement>(".review-actions button")].flatMap((b) => {
            const r = b.getBoundingClientRect();
            const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            const text = (e: Element | null) => (e?.textContent || "").replace(/\s+/g, " ").trim();
            return hit === b || b.contains(hit)
              ? []
              : [`card ${n}: «${text(b)}» is covered by «${text(hit?.closest("button") || hit)}»`];
          }), i)));
        await page.keyboard.press("ArrowLeft"); // no sé → next card, nothing recorded
      }
      await expect(overlay.locator(".review-done")).toBeVisible();
      expect(covered).toEqual([]);
    });

    test(`clean up discards unidentifiable photos only on a second tap (${vp.tag})`, async ({ context, page }) => {
      const posted: string[] = [];
      await seedSession(context, true);
      await stubBackend(page);
      await stubVision(page, posted);
      // Triage: the first dry-run call is a PARTIAL slice (time budget hit), the
      // second completes; the dashboard must loop and only then offer "Discard N".
      const triage: string[] = [];
      let queueCleared = false;
      await page.route("**/vision/people/review/triage", (r) => {
        const body = JSON.parse(r.request().postData() || "{}");
        triage.push(JSON.stringify(body));
        const partial = triage.length === 1;
        const discard = partial
          ? [{ guest_id: "guest:8", sightings: 1, reason: "no_photo" }]
          : [
              { guest_id: "guest:8", sightings: 1, reason: "no_photo" },
              { guest_id: "guest:7", sightings: 1, reason: "no_face" },
              { guest_id: "guest:6", sightings: 1, reason: "low_confidence" },
            ];
        if (body.apply) queueCleared = true;
        return r.fulfill({
          status: 200, contentType: "application/json",
          body: JSON.stringify({
            total: 5, scanned: partial ? 2 : 5, pending: partial ? 3 : 0, unjudged: 0,
            complete: !partial, kept: 1, kept_recurring: 1, discard,
            reasons: partial ? { no_photo: 1 } : { no_photo: 1, no_face: 1, low_confidence: 1 },
            applied: body.apply ? 3 : 0,
          }),
        });
      });
      // After applying, the queue re-fetch comes back smaller.
      await page.route("**/vision/people/review", (r) =>
        r.fulfill({ status: 200, contentType: "application/json",
          body: JSON.stringify(queueCleared ? { queue: reviewQueue.queue.slice(0, 2), healed: [] } : reviewQueue) }));
      await gotoSettings(page);

      const banner = page.locator(".review-banner");
      await expect(banner).toContainText("5 caras por revisar");
      await banner.getByRole("button", { name: /Limpiar/ }).click();

      // The dry run never deletes; the verdict panel asks before anything goes.
      const panel = page.locator(".review-cleanup");
      await expect(panel).toContainText("3 de 5 fotos no tienen una cara clara");
      await expect(panel).toContainText("Se quedan 2 caras que sí se pueden reconocer.");
      expect(triage).toEqual(['{"apply":false,"budget_s":15}', '{"apply":false,"budget_s":15}']);
      expect(posted).toEqual([]); // no per-card DELETEs — the service applies in one go
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(OUT, `cleanup-ready-${vp.tag}.png`) });

      // "Keep them" backs out without applying; Clean up is offered again.
      await panel.getByRole("button", { name: "Conservarlas" }).click();
      await expect(panel).toBeHidden();
      await expect(banner.getByRole("button", { name: /Limpiar/ })).toBeVisible();
      expect(triage).toHaveLength(2);

      // Run it again and discard this time: one apply call, the banner shrinks.
      await banner.getByRole("button", { name: /Limpiar/ }).click();
      await panel.getByRole("button", { name: "Descartar 3" }).click();
      expect(triage[triage.length - 1]).toBe('{"apply":true,"budget_s":15}');
      await expect(page.locator("#set-people")).toContainText("Se descartaron 3 fotos sin cara clara. Quedan 2 por revisar");
      await expect(banner).toContainText("2 caras por revisar");
      await page.screenshot({ path: path.join(OUT, `cleanup-done-${vp.tag}.png`) });
    });

    test(`swipe answers the card (${vp.tag})`, async ({ context, page }) => {
      const posted: string[] = [];
      await seedSession(context, true);
      await stubBackend(page);
      await stubVision(page, posted);
      await gotoSettings(page);
      await page.locator(".review-banner").getByRole("button", { name: /Revisar/ }).click();
      const card = page.locator(".review-card");
      await expect(card).toBeVisible();

      // Swipe right (touch) = the highlighted answer; on a card suggested as me, «Soy yo».
      const box = (await card.boundingBox())!;
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      await card.dispatchEvent("touchstart", { touches: [{ identifier: 0, clientX: cx, clientY: cy }], changedTouches: [{ identifier: 0, clientX: cx, clientY: cy }] });
      await card.dispatchEvent("touchmove", { touches: [{ identifier: 0, clientX: cx + 60, clientY: cy }], changedTouches: [{ identifier: 0, clientX: cx + 60, clientY: cy }] });
      await expect(card).toHaveAttribute("data-swipe", "yes"); // stamp shows mid-drag
      await expect(card.locator(".review-stamp-yes")).toHaveCSS("opacity", "1");
      await page.screenshot({ path: path.join(OUT, `swipe-${vp.tag}.png`) });
      await card.dispatchEvent("touchmove", { touches: [{ identifier: 0, clientX: cx + 140, clientY: cy }], changedTouches: [{ identifier: 0, clientX: cx + 140, clientY: cy }] });
      await card.dispatchEvent("touchend", { touches: [], changedTouches: [{ identifier: 0, clientX: cx + 140, clientY: cy }] });
      await expect(page.locator(".review-progress")).toHaveText("2 / 5");
      expect(posted[0]).toBe('POST /vision/guests/guest:5/promote {"user_id":"u1","name":"David"}');

      // Swipe left is «no sé» on EVERY card, suggested or not: a defer, nothing
      // recorded — the «¿Es Abuela?» card advances without a write (it comes back
      // on the next visit). The stamp says so mid-drag.
      await expect(page.locator(".review-question")).toContainText("¿Es Abuela?");
      await card.dispatchEvent("touchstart", { touches: [{ identifier: 0, clientX: cx, clientY: cy }], changedTouches: [{ identifier: 0, clientX: cx, clientY: cy }] });
      await card.dispatchEvent("touchmove", { touches: [{ identifier: 0, clientX: cx - 60, clientY: cy }], changedTouches: [{ identifier: 0, clientX: cx - 60, clientY: cy }] });
      await expect(card).toHaveAttribute("data-swipe", "no");
      await expect(card.locator(".review-stamp-no")).toHaveText("No sé");
      await expect(card.locator(".review-stamp-no")).toHaveCSS("opacity", "1");
      await card.dispatchEvent("touchmove", { touches: [{ identifier: 0, clientX: cx - 140, clientY: cy }], changedTouches: [{ identifier: 0, clientX: cx - 140, clientY: cy }] });
      await card.dispatchEvent("touchend", { touches: [], changedTouches: [{ identifier: 0, clientX: cx - 140, clientY: cy }] });
      await expect(page.locator(".review-progress")).toHaveText("3 / 5");
      expect(posted.length).toBe(1);
      // A skip leaves the previous answer's trail alone (nothing new was recorded).
      await expect(page.locator(".review-trail-text")).toContainText("→ David");

      // Same gesture, same meaning on an unknown card (← key mirrors the swipe).
      await expect(page.locator(".review-question")).toHaveText("¿Quién es?");
      await page.keyboard.press("ArrowLeft");
      await expect(page.locator(".review-progress")).toHaveText("4 / 5");
      expect(posted.length).toBe(1);

      // Labeling a brand-new guest from the card: type a name → they persist as a
      // named guest (recognised on future visits).
      await page.locator(".review-name-input").fill("Vecino");
      await page.locator(".review-name-input").press("Enter");
      await expect(page.locator(".review-progress")).toHaveText("5 / 5");
      expect(posted[1]).toBe('POST /vision/guests/guest:8/name {"name":"Vecino"}');

      // The deliberate "not them" is the quiet «No es Sam» button — the ONLY path
      // that persists a reject (never suggested as Sam again).
      await expect(page.locator(".review-question")).toContainText("¿Es Sam?");
      await page.locator(".review-alt").getByRole("button", { name: "No es Sam" }).click();
      await expect(page.locator(".review-done")).toBeVisible();
      expect(posted[2]).toBe('POST /vision/guests/guest:6/reject {"user_id":"u2"}');
      expect(posted.length).toBe(3);
    });

    test(`swipe right confirms a suggestion for someone else (${vp.tag})`, async ({ context, page }) => {
      const posted: string[] = [];
      await seedSession(context, true);
      await stubBackend(page);
      await stubVision(page, posted);
      await gotoSettings(page);
      await page.locator(".review-banner").getByRole("button", { name: /Revisar/ }).click();
      const card = page.locator(".review-card");
      await expect(card).toBeVisible();
      const box = (await card.boundingBox())!;
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
      const swipe = async (dx: number) => {
        await card.dispatchEvent("touchstart", { touches: [{ identifier: 0, clientX: cx, clientY: cy }], changedTouches: [{ identifier: 0, clientX: cx, clientY: cy }] });
        await card.dispatchEvent("touchmove", { touches: [{ identifier: 0, clientX: cx + dx, clientY: cy }], changedTouches: [{ identifier: 0, clientX: cx + dx, clientY: cy }] });
        await card.dispatchEvent("touchend", { touches: [], changedTouches: [{ identifier: 0, clientX: cx + dx, clientY: cy }] });
      };

      await swipe(-140); // 1/5 «¿Eres tú?» → no sé
      await expect(page.locator(".review-progress")).toHaveText("2 / 5");

      // Right on a named-guest suggestion = «Es Abuela» → merge into her.
      await expect(card.locator(".review-stamp-yes")).toHaveText("Es Abuela");
      await swipe(140);
      await expect(page.locator(".review-progress")).toHaveText("3 / 5");
      expect(posted).toEqual(['POST /vision/guests/guest:9/merge {"into":"guest:2"}']);

      await swipe(-140); // 3/5 unknown → no sé
      await expect(page.locator(".review-progress")).toHaveText("4 / 5");
      await swipe(-140); // 4/5 unknown → no sé
      await expect(page.locator(".review-progress")).toHaveText("5 / 5");

      // Right on another member's suggestion = «Es Sam» → promote into Sam.
      await expect(card.locator(".review-stamp-yes")).toHaveText("Es Sam");
      await swipe(140);
      await expect(page.locator(".review-done")).toBeVisible();
      expect(posted).toEqual([
        'POST /vision/guests/guest:9/merge {"into":"guest:2"}',
        'POST /vision/guests/guest:6/promote {"user_id":"u2","name":"Sam"}',
      ]);
    });
  });
}
