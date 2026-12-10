/** What one answer to a review card sends to the vision-service, and the line it leaves in the overlay's header. */
import {
  answerProfilePhoto,
  forgetGuest,
  mergeGuest,
  nameGuest,
  promoteGuest,
  rejectFaceSuggestion,
  type ReviewCard,
} from "../../utils/server-handler";
import type { SettingsState } from "./settings.model";
import { personLabel } from "./settings.words";

export type ReviewAction = "me" | "yes" | "no" | "skip" | "discard" | "assign" | "nameguest";

export interface ReviewAnswer {
  action: ReviewAction;
  card: ReviewCard;
  value?: string;
  state: SettingsState;
}

const memberOf = (state: SettingsState, id: string) => state.households.find((user) => user.id === id);

/** A camera photo offered for one member's face profile. Saying it is that
 * member adds it; any other answer (no, someone else, a guest, discard)
 * means it is never offered again. Skip leaves it for later. */
async function answerPhoto(captureId: number, { action, card, value, state }: ReviewAnswer) {
  const who =
    action === "me" ? state.meId
    : action === "yes" ? card.suggested?.id || ""
    : action === "assign" ? value || ""
    : "";
  if (action !== "skip") await answerProfilePhoto(captureId, who === card.suggested?.id ? who : null);
}

/** Confirm the suggestion: a guest card merges into the named guest (so
 * "Abuela" keeps being recognised instead of respawning as Person N); a
 * member card promotes into that member — mine OR another member's, since
 * any of us can answer for the household. */
async function confirmSuggestion({ card, state }: ReviewAnswer) {
  if (card.suggested?.kind === "guest") {
    await mergeGuest(card.guest_id, card.suggested.id);
    return true;
  }
  const id = card.suggested?.id || state.meId;
  await promoteGuest(card.guest_id, id, memberOf(state, id)?.displayName || card.suggested?.name || undefined);
  return true;
}

/** "It's someone else…" — a household member or a named guest. */
async function assignTo({ card, value, state }: ReviewAnswer) {
  if (!value) return false;
  if (value.startsWith("guest:")) await mergeGuest(card.guest_id, value);
  else await promoteGuest(card.guest_id, value, memberOf(state, value)?.displayName);
  return true;
}

/** A brand-new guest: label them once; from now on the tiers recognise
 * them ("Is this <name>?" / silent merge) across re-appearances. */
async function nameNewGuest({ card, value }: ReviewAnswer) {
  const name = (value || "").trim();
  if (!name) return false;
  await nameGuest(card.guest_id, name);
  return true;
}

/** Each answer to an unknown face's card. False = there was nothing to send. */
const CLUSTER_ANSWERS: Record<ReviewAction, (answer: ReviewAnswer) => Promise<boolean>> = {
  me: async ({ card, state }) => {
    await promoteGuest(card.guest_id, state.meId, memberOf(state, state.meId)?.displayName);
    return true;
  },
  yes: confirmSuggestion,
  assign: assignTo,
  nameguest: nameNewGuest,
  // "Not them" sticks: this cluster is never suggested as that identity
  // again — it falls to the next-best identity or the everyone-reviews tier.
  no: async ({ card, state }) => {
    await rejectFaceSuggestion(card.guest_id, card.suggested?.id || state.meId);
    return true;
  },
  discard: async ({ card }) => {
    await forgetGuest(card.guest_id);
    return true;
  },
  skip: async () => true, // defer, nothing recorded
};

/** Sends the answer. False when it carried nothing to send (no one picked, an empty name). */
export async function sendReviewAnswer(answer: ReviewAnswer): Promise<boolean> {
  if (answer.card.capture_id) {
    await answerPhoto(answer.card.capture_id, answer);
    return true;
  }
  return CLUSTER_ANSWERS[answer.action](answer);
}

// ── the answer trail ────────────────────────────────────────────────────────

/** Who the card went to, in words, and the member it was promoted into (non-empty = undoable). */
interface Outcome {
  target: string;
  assignedTo: string;
}

function memberName(state: SettingsState, id: string) {
  const user = memberOf(state, id);
  return user ? user.displayName || user.username : id;
}

function assignOutcome({ value, state }: ReviewAnswer): Outcome {
  if (!value) return { target: "", assignedTo: "" };
  if (!value.startsWith("guest:")) return { target: memberName(state, value), assignedTo: value };
  return { target: state.namedGuests.find((person) => person.id === value)?.label || "un invitado", assignedTo: "" };
}

const OUTCOMES: Record<Exclude<ReviewAction, "skip">, (answer: ReviewAnswer) => Outcome> = {
  me: ({ state }) => ({ target: memberName(state, state.meId), assignedTo: state.meId }),
  yes: ({ card, state }) => ({
    target: card.suggested?.name || (card.suggested ? memberName(state, card.suggested.id) : ""),
    assignedTo: card.suggested?.kind === "member" ? card.suggested.id : "",
  }),
  assign: assignOutcome,
  nameguest: ({ value }) => ({ target: `invitado nuevo «${value}»`, assignedTo: "" }),
  no: ({ card, state }) => ({
    target: `no es ${card.suggested?.name || memberName(state, card.suggested?.id || state.meId)}`,
    assignedTo: "",
  }),
  discard: () => ({ target: "descartada", assignedTo: "" }),
};

/** The header line for a recorded answer ("Person 12 → Ana") and whether it can be
 * undone: only a member promote of an unknown face can. A profile-photo answer is
 * not a cluster promote: no undo there (a photo is taken back out of the profile
 * from the service, not by detaching a cluster). */
export function answerTrail(answer: ReviewAnswer, action: Exclude<ReviewAction, "skip">): { text: string; undoable: boolean } {
  const { card } = answer;
  const { target, assignedTo } = OUTCOMES[action](answer);
  if (card.capture_id) {
    const text = assignedTo === card.suggested?.id ? `Foto de cámara → perfil de ${target}` : "Foto de cámara → no se usa";
    return { text, undoable: false };
  }
  return { text: `${personLabel(card.label)} → ${target}`, undoable: !!assignedTo };
}
