/** What the hub's `GET /battery-report` returns for one battery board (server/src/power/battery-report.ts). */
export type HubBatteryBoard = {
  board: string;
  node: string;
  zone: string | null;
  now: { mv: number; pct: number; at: string } | null;
  /** Seconds between wakes: what the hub wants or what the board's cell affords, whichever is longer. */
  wakeS?: number | null;
  /** What the hub wants (seconds) and why: a rule reads it and what it drives runs · a rule reads it · nothing does. */
  wantS?: number | null;
  wantWhy?: "running" | "wired" | "free" | null;
  verdict: "learning" | "ok" | "watch" | "short" | "silent";
  flag: boolean;
  cycles: number;
  avg: { dayGainPct: number; nightDrainPct: number; nightPctPerHour: number; netPct: number } | null;
  daysWithoutSun: number | null;
  months: { month: string; cycles: number; dayGainPct: number; nightDrainPct: number; netPct: number; daysFull: number }[];
  days?: { date: string; sunrise: string; sunset: string; dawnMv: number | null; duskMv: number | null; gainPct: number | null; endedFull: boolean }[];
  nights?: { from: string; to: string; hours: number; drainPct: number }[];
};

/** One mark: `up` grows from the baseline toward the top half, `down` toward the bottom half; height is a share of
 * that half. */
export type MarkView = { cls: string; style: Record<string, string> };
export type BarView = { key: string; label: string; day: MarkView; night: MarkView; title: string };
export type StatView = { key: string; label: string; value: string };
export type MonthView = { key: string; label: string; day: string; night: string; net: string; full: string };

export type BoardView = {
  key: string;
  room: string;
  id: string;
  pill: string;
  tone: string;
  now: string;
  icon: string;
  heard: string;
  wake: string;
  sentence: string;
  stats: StatView[];
  hasStats: boolean;
  bars: BarView[];
  hasBars: boolean;
  months: MonthView[];
  hasMonths: boolean;
};

export type RangeView = { days: number; label: string; cls: string };

export type BatteriesState = {
  boards: BoardView[];
  ranges: RangeView[];
  loaded: boolean;
  empty: boolean;
  error: string;
  pick: (days: number) => void;
};
