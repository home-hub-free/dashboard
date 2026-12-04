/** One thing the house noted in a conversation (nlu/profiles.py `seen`). */
export type HubSeen = { id: number; ts: number; side: string; said: boolean; note: string };

/** One way of being answered, as the hub returns it: `side` is null while the evidence does not settle it. */
export type HubWay = { key: string; side: string | null; why: "dicho" | "visto" | null; count: Record<string, number>; seen: HubSeen[] };

/** A member's card (`GET /profiles`). */
export type HubProfile = {
  id: string;
  name: string;
  talks: number;
  said: number;
  spoken: number;
  typed: number;
  words: number | null;
  since: number | null;
  last: number | null;
  hours: Record<string, number>;
  ways: HubWay[];
  names: { id: number; dice: string; es: string; n: number }[];
  /** As the family told Catalina («el 14 de marzo»); she reads it for a reminder on a birthday. */
  birthday?: { id: number; month: number; day: number; year: number | null } | null;
  lines: Record<string, number>;
};

/** What the template renders: plain values only (the loops read primitives). */
/** `pos`: where the knob sits (`pos-left` | `pos-open` | `pos-right`); `cls`: `settled` | `open`. */
export type WayView = { key: string; ask: string; left: string; right: string; pos: string; cls: string; state: string; leftN: string; rightN: string };
export type NoteView = { id: number; about: string; how: string; when: string; note: string };
export type NameView = { id: number; dice: string; es: string; times: string };
export type ProfileView = {
  id: string;
  name: string;
  talksLabel: string;
  none: boolean;
  facts: string[];
  ways: WayView[];
  notes: NoteView[];
  hasNotes: boolean;
  names: NameView[];
  hasNames: boolean;
  /** «14 de marzo» (with the year when it was said); `birthdayId` throws it out. */
  birthday: string;
  birthdayId: number;
  hasBirthday: boolean;
};

export type ProfilesState = {
  profiles: ProfileView[];
  loaded: boolean;
  error: string;
  busy: boolean;
  forget: (kind: string, id: number) => void;
};
