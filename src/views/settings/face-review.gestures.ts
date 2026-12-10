import type { FaceReview } from "./face-review";

interface Drag {
  startX: number;
  dragging: boolean;
}

const cardEl = () => document.querySelector<HTMLElement>(".review-card");

// Gestures are the SAME on every card (part of the stable-CTA posture):
// left = "not sure" (defer — a deliberate "not them" is the quiet reject
// button), right = the highlighted answer (the suggestion when there is one,
// else "it's me"; nothing when I already said "not me" on the cluster).
const swipeLeft = (review: FaceReview) => review.answer("skip");
const swipeRight = (review: FaceReview) =>
  review.state.reviewTier === "suggest"
    ? review.answer("yes")
    : review.state.reviewMeShown ? review.answer("me") : undefined;

function dragStart(drag: Drag, event: TouchEvent) {
  if (!(event.target as HTMLElement | null)?.closest?.(".review-card")) return;
  drag.dragging = true;
  drag.startX = event.touches[0].clientX;
}

function dragMove(drag: Drag, event: TouchEvent) {
  if (!drag.dragging) return;
  const dx = event.touches[0].clientX - drag.startX;
  const card = cardEl();
  if (!card) return;
  card.style.transition = "none";
  card.style.transform = `translateX(${dx}px) rotate(${dx / 24}deg)`;
  card.dataset.swipe = dx > 40 ? "yes" : dx < -40 ? "no" : "";
}

function dragEnd(review: FaceReview, drag: Drag, event: TouchEvent) {
  if (!drag.dragging) return;
  drag.dragging = false;
  const dx = (event.changedTouches[0]?.clientX ?? drag.startX) - drag.startX;
  const card = cardEl();
  if (Math.abs(dx) > 90 && review.state.reviewHasCard && !review.state.reviewBusy) {
    if (dx > 0) swipeRight(review);
    else swipeLeft(review);
    // answering re-renders a fresh, untransformed card — nothing to reset
  } else if (card) {
    card.style.transition = "transform 0.18s ease";
    card.style.transform = "";
    card.dataset.swipe = "";
  }
}

function keyDown(review: FaceReview, event: KeyboardEvent) {
  if (!review.state.reviewOpen) return;
  if (event.key === "Escape") review.close();
  if (!review.state.reviewHasCard || review.state.reviewBusy) return;
  if (event.key === "ArrowRight") swipeRight(review);
  if (event.key === "ArrowLeft") swipeLeft(review);
}

/** Tinder-style input: swipe right = the highlighted answer (the suggestion if
 * any, else "it's me"), swipe left = "not sure" — identical on every card; ⇄
 * arrow keys mirror it, Esc closes. The drag moves the card via direct style
 * writes (no state churn → no re-render per frame); listeners live on document
 * so they survive bindrjs region re-renders. Returns what takes them off. */
export function bindReviewGestures(review: FaceReview): () => void {
  const drag: Drag = { startX: 0, dragging: false };
  const onStart = (event: TouchEvent) => dragStart(drag, event);
  const onMove = (event: TouchEvent) => dragMove(drag, event);
  const onEnd = (event: TouchEvent) => dragEnd(review, drag, event);
  const onKey = (event: KeyboardEvent) => keyDown(review, event);

  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchmove", onMove, { passive: true });
  document.addEventListener("touchend", onEnd);
  document.addEventListener("keydown", onKey);
  return () => {
    document.removeEventListener("touchstart", onStart);
    document.removeEventListener("touchmove", onMove);
    document.removeEventListener("touchend", onEnd);
    document.removeEventListener("keydown", onKey);
  };
}
