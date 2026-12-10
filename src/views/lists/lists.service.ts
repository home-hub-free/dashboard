import { server, authedFetch, headers } from "../../utils/server-handler";
import type { HubList, ListView } from "./lists.model";

/** Lists API client (`/lists` on the hub) + the pure view builder. Voice and the Catalina chat write the same routes. */

export async function fetchLists(): Promise<HubList[]> {
  const res = await fetch(`${server}lists`, { headers });
  if (!res.ok) throw new Error(`lists failed (${res.status})`);
  const body = await res.json();
  return Array.isArray(body?.lists) ? body.lists : [];
}

async function mutate(method: string, path: string, body?: any): Promise<any> {
  const res = await authedFetch(server + path, { method, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.warn(`${method} ${path} failed (${res.status})`, data?.error);
    throw new Error(method === "DELETE" ? "No se pudo quitar" : "No se pudo apuntar");
  }
  return data;
}

export const addItem = (list: string, text: string) => mutate("POST", "lists/items", { list, text });
export const makeList = (name: string) => mutate("POST", "lists", { name });
export const removeItem = (itemId: number) => mutate("DELETE", `lists/items/${itemId}`);
export const removeList = (listId: string) => mutate("DELETE", `lists/${encodeURIComponent(listId)}`);

const cap = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);

export function buildLists(lists: HubList[], confirmingId: string | null): ListView[] {
  return lists.map((list) => ({
    id: list.id,
    name: list.name,
    title: cap(list.name),
    countLabel: list.items.length === 0 ? "vacía" : list.items.length === 1 ? "1 cosa" : `${list.items.length} cosas`,
    empty: list.items.length === 0,
    confirming: confirmingId === list.id,
    items: list.items.map((index) => ({ id: index.id, text: index.text })),
  }));
}
