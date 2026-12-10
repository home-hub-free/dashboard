import { server, authedFetch } from "./base";

/** Listen mode for one room (hub /listen/room → the listen service; docs/plans/LISTEN_MODE.md):
 * whether the house hears that room, its quiet hours, and why it is closed right now. */
export interface ListenRoom {
  zone: string;
  house_on: boolean;
  on: boolean;
  quiet: [number, number];
  own_quiet: boolean;
  house_quiet: [number, number];
  why: null | "house_off" | "dev_mode" | "room_off" | "paused" | "quiet_hours" | "sleep_sounds";
  satellite: boolean;
}

export async function getListenRoom(zone: string): Promise<ListenRoom | null> {
  try {
    const res = await authedFetch(server + "listen/room?zone=" + encodeURIComponent(zone));
    return res.ok ? ((await res.json()) as ListenRoom) : null;
  } catch {
    return null; // listen service down / not installed: the sheet simply shows no listen controls
  }
}

export async function setListenRoom(body: { zone: string; on?: boolean; quiet?: [number, number] | null }): Promise<ListenRoom | null> {
  try {
    const res = await authedFetch(server + "listen/room", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok ? ((await res.json()) as ListenRoom) : null;
  } catch {
    return null;
  }
}
