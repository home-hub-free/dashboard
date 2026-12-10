export const MINUTES_PER_DAY = 1440;
export const SNAP_MINUTES = 15;

export function normalize(minutes: number): number {
  return ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

export function snap(minutes: number): number {
  return normalize(Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES);
}

/** Parse a strict 24h "HH:MM" — what a native `type="time"` input always sends
 * (sans seconds) when it has a value at all. Null for anything else, including
 * "" (a cleared field), so callers can tell "no value" from "bad value" apart
 * from a real 00:00. */
export function parseHHMM(text: string | null | undefined): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(text || "");
  if (!match) return null;
  const hour = Number(match[1]);
  const min = Number(match[2]);
  if (hour > 23 || min > 59) return null;
  return hour * 60 + min;
}

export function formatHHMM(minutes: number): string {
  const minute = normalize(minutes);
  const hour = Math.floor(minute / 60);
  const mm = minute % 60;
  return `${String(hour).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** Forward (never-negative, wrap-aware) distance from `from` to `to` around the
 * 24h clock — 0 when equal, growing toward (but never reaching) 1440 "the long
 * way around." This is the same quantity `paintPositions` branches on to decide
 * whether a range wraps past midnight (there, `a <= b` is just `forwardDistance
 * (a, b) === b - a`) — so a valid wrapped window and this distance are the same
 * concept measured two ways. EFFECT_CREATION_FOLLOWUPS.md 1.3's min-gap guard is
 * simply "this must be >= SNAP_MINUTES." */
export function forwardDistance(from: number, to: number): number {
  return normalize(to - from);
}

// ---- min-gap invariant (EFFECT_CREATION_FOLLOWUPS.md 1.3) -----------------
//
// Range mode only: `from` and `to` must stay >= SNAP_MINUTES apart by
// forwardDistance (the same forward/wrapped measure `paintPositions` already
// renders by), so a window that wraps past midnight (e.g. 23:45 -> 00:00, a
// valid 15-min window) is untouched — `from === to` (forwardDistance 0) is
// the one state this forbids, since it is the sole degenerate case: the
// server's `between` evaluator (`dynamic-evaluate.ts`) can never match an
// equal-endpoint window, making it a silently dead rule. Point mode has no
// second endpoint to compare against and is always passed through unchanged.
//
// Every clamp here moves the endpoint TOWARD its own last valid position —
// never swaps which value is `from` vs `to`. Once the gap sits at its floor,
// further movement toward the other handle simply has no further effect
// (like an ordinary min-gap range slider refusing to compress past its
// minimum) rather than letting one handle leapfrog its partner.


/** Clamp a candidate `from` against a FIXED `to` — used wherever `from` is
 * the endpoint actively moving (its own drag/keyboard/input path). */
export function clampFrom(isRange: boolean, candidateFrom: number, fixedTo: number): number {
  if (!isRange) return candidateFrom;
  return forwardDistance(candidateFrom, fixedTo) < SNAP_MINUTES ? normalize(fixedTo - SNAP_MINUTES) : candidateFrom;
}

/** Clamp a candidate `to` against a FIXED `from` — used wherever `to` is the
 * endpoint actively moving. */
export function clampTo(isRange: boolean, fixedFrom: number, candidateTo: number): number {
  if (!isRange) return candidateTo;
  return forwardDistance(fixedFrom, candidateTo) < SNAP_MINUTES ? normalize(fixedFrom + SNAP_MINUTES) : candidateTo;
}

/** Used only where `from`/`to` arrive TOGETHER as a fresh pair (the
 * constructor's initial value, `setValue`'s programmatic update) rather than
 * one endpoint moving against a fixed partner. `from` is treated as the
 * anchor (it's the mode's primary handle — `primaryKind`) and `to` is pulled
 * forward to close the gap if the incoming pair itself violates it, e.g. a
 * stored effect with from===to. */
export function clampPair(isRange: boolean, first: number, second: number): { a: number; b: number } {
  return { a: first, b: clampTo(isRange, first, second) };
}
