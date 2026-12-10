const VOICE = 0.06; // RMS above this counts as speech

export type SpeechLimits = { maxMs: number; minMs: number; silenceMs: number };

/** Voice activity over one recorded line: fed the mic level on every tick, it keeps
 * the loudest level heard and says when the line is over — the speaker went quiet
 * after actually saying something (never before `minMs`), or `maxMs` ran out. */
export class SpeechWatch {
  peak = 0;
  private spoke = false;
  private quietSince = 0;
  private readonly startedAt = performance.now();
  private readonly limits: SpeechLimits;

  constructor(limits: SpeechLimits) {
    this.limits = limits;
  }

  /** Take one level reading; true once the recording should stop. */
  heard(level: number): boolean {
    if (level > this.peak) this.peak = level;
    const now = performance.now();
    const elapsed = now - this.startedAt;
    if (level > VOICE) {
      this.spoke = true;
      this.quietSince = 0;
    } else if (this.spoke) {
      if (!this.quietSince) this.quietSince = now;
    }
    const silentLongEnough = this.spoke && this.quietSince && now - this.quietSince > this.limits.silenceMs;
    return elapsed > this.limits.maxMs || Boolean(silentLongEnough && elapsed > this.limits.minMs);
  }
}
