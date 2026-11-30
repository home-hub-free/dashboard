/** A household list as the hub returns it (`GET /lists`). */
export type HubList = { id: string; name: string; items: { id: number; text: string }[] };

/** What the template renders: plain values only (the loop reads primitives). */
export type ListView = {
  id: string;
  name: string;
  title: string;
  countLabel: string;
  empty: boolean;
  confirming: boolean;
  items: { id: number; text: string }[];
};

export type ListsState = {
  lists: ListView[];
  loaded: boolean;
  none: boolean;
  error: string;
  busy: boolean;
  addKey: (event: KeyboardEvent, listId: string) => void;
  add: (listId: string) => void;
  done: (itemId: number) => void;
  askRemove: (listId: string) => void;
  cancelRemove: () => void;
  remove: (listId: string) => void;
  createKey: (event: KeyboardEvent) => void;
  create: () => void;
};
