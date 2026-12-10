/** One review card flattened into the primitive fields the overlay renders (reassigning
 * primitives re-renders the gated region and is null-safe — lightbox posture). */
import type { SessionUser } from "../../utils/auth";
import type { ReviewCard } from "../../utils/server/face-review";
import type { SettingsState } from "./settings.model";
import { personLabel } from "./settings.words";

/** The photo, its label and the suggestion the card asks about. */
export function showCardFacts(state: SettingsState, card: ReviewCard | undefined, index: number) {
  state.reviewHasCard = !!card;
  state.reviewIndex = Math.min(index + 1, state.reviewTotal);
  state.reviewThumbUrl = card?.thumbUrl || "";
  state.reviewLabel = personLabel(card?.label || "");
  state.reviewSightings = card?.sightings || 0;
  state.reviewTier = card?.tier || "";
  state.reviewSuggestKind = card?.suggested?.kind || "";
  state.reviewSuggestName = card?.suggested?.name || "";
  // Self-identification ("Is this you?") vs answering for someone else ("Is this
  // Ana / Abuela?") — same yes/no mechanics, different phrasing.
  state.reviewSuggestIsMe = card?.suggested?.kind === "member" && card.suggested.id === state.meId;
  state.reviewScore = card?.suggested ? Math.round(card.suggested.score * 100) : 0;
}

/** FIXED answer slots: the ROSTER decides which buttons exist and where (me,
 * then the other members in roster order) so a run of cards never swaps CTAs
 * under muscle memory. The per-card ranking only moves the `likely` highlight;
 * a slot disappears only when that identity was answered "not them" for this
 * cluster. A named-guest candidate takes the stable LAST slot. */
export function showAnswerSlots(state: SettingsState, card: ReviewCard | undefined) {
  const rejected = card?.rejected_user_ids || [];
  state.reviewMeShown = !!card && !rejected.includes(state.meId);
  const others = state.households.filter((user) => user.id !== state.meId && !rejected.includes(user.id));
  const label = (user?: SessionUser) => (user ? `Es ${user.displayName || user.username}` : "");
  state.reviewM2Id = others[0]?.id || "";
  state.reviewM2Label = label(others[0]);
  state.reviewM3Id = others[1]?.id || "";
  state.reviewM3Label = label(others[1]);
  const guest = (card?.candidates || []).find((candidate) => candidate.kind === "guest" && candidate.name);
  state.reviewGuestId = guest?.id || "";
  state.reviewGuestLabel = guest ? `Es ${guest.name}` : "";
}

/** The highlight: the suggestion when there is one, else the top-ranked
 * candidate — rendered as emphasis + score ON its slot, never as reordering. */
export function showLikelyAnswer(state: SettingsState, card: ReviewCard | undefined) {
  const likely = card?.suggested || (card?.candidates || [])[0] || null;
  state.reviewLikelyId = likely?.id || "";
  state.reviewLikelyScore = likely ? Math.round(likely.score * 100) : 0;
}
