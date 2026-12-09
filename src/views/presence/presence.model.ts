/** One silent stretch drawn on a day's 24 h track: `out` the person was out, `wrong` the phone was silent while they
 * were seen inside, `blip` a short silence (the phone was slow to answer). */
export type SegView = { key: string; cls: string; style: Record<string, string>; title: string };
export type DayView = { key: string; label: string; segs: SegView[] };
export type StatView = { key: string; label: string; value: string };

export type MemberView = {
  key: string;
  name: string;
  pill: string;
  tone: string;
  phone: string;
  sentence: string;
  stats: StatView[];
  hasStats: boolean;
  days: DayView[];
  hasDays: boolean;
};

export type RangeView = { days: number; label: string; cls: string };

export type PresenceState = {
  house: string;
  houseTone: string;
  houseSay: string;
  members: MemberView[];
  ranges: RangeView[];
  loaded: boolean;
  watching: boolean;
  error: string;
  pick: (days: number) => void;
};
