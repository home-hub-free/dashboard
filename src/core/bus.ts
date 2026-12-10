import type { Tab } from '../components/tabs/tabs.model';
import type { Device } from '../views/home/devices/devices.model';
import type { Sensor } from '../views/home/sensors/sensors.model';
import type { ZoneOccupant, VisionCameraStatus } from '../utils/server-handler';

export type BusEvents = {
  'menu:change': { menuId: string; menuName: string; tabs: Tab[] };
  'tab:change': { tabId: string };
  'device:update': Device;
  'device:declare': Device;
  'sensor:update': Sensor;
  'sensor:declare': Sensor;
  // Per-zone occupancy/identity from the vision-service
  // — drives the camera tile's "who is here" headline (§6).
  'vision:occupancy': Record<string, ZoneOccupant[]>;
  // Per-camera worker health from the same poll — drives the tile's stream/detection
  // status badge (frames flowing? backend detecting, or null stub?).
  'vision:cameras': VisionCameraStatus[];
  'ws:status': { state: 'connected' | 'disconnected' | 'syncing' };
  // Fired when a full-state resync settles — success or failure. Views use it to
  // leave their skeleton first-load state (and show real empty/error states).
  'sync:done': { ok: boolean };
  // The hub's agenda changed (an entry was created/edited/removed, or the scheduler fired one) —
  // the socket mirror of `agenda-update`; the Agenda view refetches (LOCAL_AGENDA).
  'agenda:changed': { reason?: string; id?: string };
  // A household list changed on the hub (the dashboard, voice or the Catalina chat wrote it) — the socket
  // mirror of `lists-update`; the Listas view refetches.
  'lists:changed': { list?: string };
  // Who is home changed on the hub (a member left or came back, the house emptied) — the socket mirror of `home-update`.
  'home:changed': import('../utils/home').HomeNow | null;
};

type Handler<Key extends keyof BusEvents> = (data: BusEvents[Key]) => void;

class EventBus {
  private map = new Map<string, Handler<any>[]>();

  emit<Key extends keyof BusEvents>(event: Key, data?: BusEvents[Key]) {
    (this.map.get(event) || []).forEach(fn => fn(data));
  }

  on<Key extends keyof BusEvents>(event: Key, handler: Handler<Key>): () => void {
    const list = this.map.get(event) || [];
    list.push(handler);
    this.map.set(event, list);
    return () => this.off(event, handler);
  }

  off<Key extends keyof BusEvents>(event: Key, handler: Handler<Key>) {
    const list = this.map.get(event) || [];
    this.map.set(event, list.filter(fn => fn !== handler));
  }
}

export const bus = new EventBus();
