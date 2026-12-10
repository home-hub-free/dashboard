import { clampPair, parseHHMM } from "./clock";
import type { TimeRangeTrackPointValue, TimeRangeTrackRangeValue, TimeRangeTrackValue } from "./time-range-track";

/** The minutes pair a handed-in value stands for; a part that does not parse
 * keeps its fallback. In "point" mode both ends are the one time. */
export function pairFromValue(
  isRange: boolean,
  value: TimeRangeTrackValue,
  fallbackFrom: number,
  fallbackTo: number,
): { a: number; b: number } {
  if (isRange) {
    const range = value as TimeRangeTrackRangeValue;
    return clampPair(isRange, parseHHMM(range.from) ?? fallbackFrom, parseHHMM(range.to) ?? fallbackTo);
  }
  const at = parseHHMM((value as TimeRangeTrackPointValue).at) ?? fallbackFrom;
  return { a: at, b: at };
}
