import { listFaceReview, type ReviewCard } from "../../utils/server/face-review";
import { undoPromote } from "../../utils/server/faces";
import { positionRing } from "./face-ring";
import { answerTrail, sendReviewAnswer, type ReviewAction } from "./face-review.answer";
import { showAnswerSlots, showCardFacts, showLikelyAnswer } from "./face-review.card";
import { ReviewCleanup } from "./face-review.cleanup";
import { bindReviewGestures } from "./face-review.gestures";
import type { HouseholdServiceClass } from "./household.service";
import { setViewerNavHidden } from "./settings.words";

/**
 * Face review — the "Is this you?" card stack.
 * The queue is confidence-tiered server-side (vision /people/review) across
 * EVERY known identity; the definitely-them tier auto-merges before we ever see
 * it. ANY household member can answer EVERY card — guests never log in, so
 * persisting them (and clearing the whole queue) is the household's job. The
 * ordering keeps self-identification first: cards suggested as YOU ("Is this
 * you?"), then named guests / unclaimed faces, then cards that look like OTHER
 * members ("Is this Ana?" — answer for them). Answers feed the gallery back
 * (promote / merge / reject), so every swipe makes tomorrow's recognition sharper.
 */
export class FaceReview {
  readonly cleanup = new ReviewCleanup(this);
  private cursor = 0;
  private gesturesOff: (() => void) | null = null;
  // The queue lives here as a PLAIN array, never on the bind: the template only
  // needs the count, and proxying ~150 card objects registered thousands of
  // reactive paths that made every later state write pay a full-graph scan.
  private queue: ReviewCard[] = [];
  /** The card behind the last recorded answer when that answer can be undone (a member assign). */
  private lastAssign: ReviewCard | null = null;
  private faceBox: number[] | null = null;

  constructor(private household: HouseholdServiceClass) {}

  get state() {
    return this.household.state;
  }

  async refresh() {
    const { cards, healed } = await listFaceReview();
    const rank = (card: ReviewCard) =>
      card.suggested?.kind === "member"
        ? card.suggested.id === this.state.meId ? 0 : 3
        : card.suggested ? 1 : 2;
    this.queue = [...cards].sort((first, second) => rank(first) - rank(second));
    this.state.reviewCount = this.queue.length;
    this.state.reviewOthers = cards.filter((card) => rank(card) === 3).length;
    this.state.reviewHealed = healed;
    if (healed > 0) this.household.people.refresh(); // auto-merges changed the roster
  }

  open() {
    if (!this.queue.length) return;
    this.state.reviewTotal = this.queue.length;
    this.state.reviewMsg = "";
    this.state.reviewBusy = false;
    this.lastAssign = null;
    this.state.reviewLast = "";
    this.state.reviewLastUndoable = false;
    this.state.reviewOpen = true;
    setViewerNavHidden(true); // the phone nav bar can't be out-stacked from here — hide it
    this.present(0);
    this.gesturesOff?.(); // never stack listeners across reopens
    this.gesturesOff = bindReviewGestures(this);
  }

  async close() {
    this.gesturesOff?.();
    this.gesturesOff = null;
    this.state.reviewOpen = false;
    setViewerNavHidden(false);
    await this.household.people.refresh(); // answers changed the roster + the queue
    await this.refresh();
  }

  /** Drops what lives outside the bind (the document's listeners, the queue) when the view goes away. */
  release() {
    this.gesturesOff?.();
    this.gesturesOff = null;
    this.lastAssign = null;
    this.queue = [];
  }

  private present(index: number) {
    this.cursor = index;
    const card: ReviewCard | undefined = this.queue[index];
    showCardFacts(this.state, card, index);
    showAnswerSlots(this.state, card);
    showLikelyAnswer(this.state, card);
    this.faceBox = card?.face_box && card.face_box.length === 4 ? card.face_box : null;
    this.state.reviewHasFaceBox = !!this.faceBox;
    this.state.reviewNoFace = !!card?.no_face;
    this.state.reviewIsPhoto = !!card?.capture_id;
    // The ring needs the RENDERED image's geometry — position it after this
    // state write has re-rendered the card (and again once the image loads).
    requestAnimationFrame(() => this.positionFaceRing());
  }

  /** Ring THE face the card is about. The photo renders object-fit:contain (so a
   * face can never be crop-cut out of view); this maps the normalized face box
   * through the contain transform onto the displayed image. */
  private positionFaceRing() {
    positionRing("img.review-card-img", ".review-face-ring", this.faceBox, () => this.positionFaceRing());
  }

  async answer(action: ReviewAction, value?: string) {
    const card = this.queue[this.cursor];
    if (!card || this.state.reviewBusy) return;
    const answer = { action, card, value, state: this.state };
    this.state.reviewBusy = true;
    try {
      if (!(await sendReviewAnswer(answer))) {
        this.state.reviewBusy = false;
        return;
      }
      this.state.reviewMsg = "";
    } catch (err: any) {
      this.state.reviewMsg = err?.message || "No se pudo guardar esa respuesta";
      this.state.reviewBusy = false;
      return;
    }
    // Keep the LAST recorded answer visible in the overlay header ("Person 12 →
    // Ana") — with Undo when it was a member assign — so a mis-tap in a fast run is
    // noticed on the very next card, not ten Anas later. Skips leave no trail
    // (nothing was recorded).
    if (action !== "skip") {
      const trail = answerTrail(answer, action);
      this.lastAssign = trail.undoable ? card : null;
      this.state.reviewLast = trail.text;
      this.state.reviewLastUndoable = trail.undoable;
    }
    this.state.reviewBusy = false;
    this.present(this.cursor + 1);
  }

  /** Undo the last member assign: detach the cluster WITHOUT a "not them" brand
   * (an oops is not a rejection), put the card back under the cursor, and re-ask
   * it. Only member promotes are cleanly reversible — guest merges fold centroids
   * and discards delete — so only those get the button. */
  async undo() {
    const card = this.lastAssign;
    if (!card || this.state.reviewBusy) return;
    this.state.reviewBusy = true;
    try {
      await undoPromote(card.guest_id);
    } catch (err: any) {
      this.state.reviewMsg = err?.message || "No se pudo deshacer";
      this.state.reviewBusy = false;
      return;
    }
    this.lastAssign = null;
    this.state.reviewLast = "";
    this.state.reviewLastUndoable = false;
    this.state.reviewMsg = "";
    this.queue.splice(this.cursor, 0, card);
    this.state.reviewCount = this.queue.length;
    this.state.reviewBusy = false;
    this.present(this.cursor); // re-ask the undone card
  }
}
