import { Device } from '../views/home/devices/devices.model';
import { Sensor } from '../views/home/sensors/sensors.model';
import { Effect } from '../views/automations/automations.model';

export type AppState = {
  devices: Device[];
  sensors: Sensor[];
  effects: Effect[];
  zones: string[];
  activeMenuId: string;
  activeTabId: string;
};

type Listener<Value> = (value: Value) => void;

class Store {
  private state: AppState = {
    devices: [],
    sensors: [],
    effects: [],
    zones: [],
    activeMenuId: '',
    activeTabId: '',
  };
  private listeners = new Map<keyof AppState, Set<Listener<any>>>();

  get<Key extends keyof AppState>(key: Key): AppState[Key] {
    return this.state[key];
  }

  set<Key extends keyof AppState>(key: Key, value: AppState[Key]) {
    this.state[key] = value;
    this.listeners.get(key)?.forEach(fn => fn(value));
  }

  subscribe<Key extends keyof AppState>(key: Key, listener: Listener<AppState[Key]>): () => void {
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    this.listeners.get(key)!.add(listener);
    return () => this.listeners.get(key)!.delete(listener);
  }
}

export const store = new Store();
