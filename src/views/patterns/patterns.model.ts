/** A pattern as the hub serves it (`GET /patterns`, docs/plans/PATTERNS.md «The contract»). */
export type HubPattern = {
  id: number;
  kind: "device" | "room" | "person";
  source: "hand" | "rooms" | "cameras" | "talk";
  value: boolean | number | null;
  zone: string | null;
  person: string | null;
  rhythm: string | null;
  from: string | null;
  to: string | null;
  hits: number;
  chances: number;
  marks: { day: string; hit: boolean }[];
  guess: boolean;
  flag: "undoes_rule" | null;
  text: string | null;
  state: "live" | "dismissed";
  name: string | null;
  person_name: string | null;
  handled: { by: "rule" | "calendar"; id: number | string } | null;
};

/** The last night's score: `right` of `of` predictions came true on `day`. */
export type HubScore = { day: string; right: number; of: number };

export type DotView = { key: number; cls: string };

export type RowView = {
  id: number;
  title: string;
  when: string;
  kindLabel: string;
  dots: DotView[];
  hasDots: boolean;
  count: string;
  guess: boolean;
  guessNote: string;
  warns: boolean;
  handledNote: string;
  canDismiss: boolean;
};

export type GroupView = { key: string; title: string; quiet: boolean; open: boolean; rows: RowView[] };

export type FilterView = { kind: string; label: string; cls: string };

export type PatternsState = {
  groups: GroupView[];
  filters: FilterView[];
  score: string;
  loaded: boolean;
  empty: boolean;
  error: string;
  busy: boolean;
  toggle: (kind: string) => void;
  dismiss: (id: number) => void;
};
