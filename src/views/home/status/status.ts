import { Component } from "../../../core/component";
import { store } from "../../../store/store";
import { showToaster } from "../../../components/popup-message/popup-message";
import { getWeather, Weather } from "../../../utils/server/house";
import { setServerChannel } from "../../../utils/server/nodes";
import { Device } from "../devices/devices.model";
import { deviceChannels } from "../devices/channels";
import { bus } from "../../../core/bus";
import { fetchAgenda, dateKey } from "../../agenda/agenda.service";
import template from "./status.html?raw";
import { HomeStatusState } from "./status.model";

/** Date only — no clock time (the OS already shows the time; it was redundant here). */
function dateLabel(date = new Date()): string {
  return date.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
}

/** Map a WMO weather-interpretation code to an iconoir glyph (the set we ship). Broad
 * buckets — clear / cloud / fog / rain / heavy-rain / snow / storm — are all the
 * glanceability target needs. Falls back to a neutral cloud for unmapped codes. */
function weatherIcon(code: number | null): string {
  if (code == null) return "iconoir-cloud";
  if (code <= 1) return "iconoir-sun-light"; // clear / mainly clear
  if (code === 2) return "iconoir-cloud-sunny"; // partly cloudy
  if (code === 3) return "iconoir-cloud"; // overcast
  if (code === 45 || code === 48) return "iconoir-fog";
  if (code === 65 || code === 67 || code === 82) return "iconoir-heavy-rain";
  if (code === 95 || code === 96 || code === 99) return "iconoir-thunderstorm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "iconoir-snow";
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "iconoir-rain";
  return "iconoir-cloud";
}

/** The same WMO code as a short Spanish conditions label (the hub's own
 * description is English). "" for a code we don't know — the caller falls back. */
function weatherText(code: number | null): string {
  if (code == null) return "";
  if (code === 0) return "Despejado";
  if (code === 1) return "Mayormente despejado";
  if (code === 2) return "Parcialmente nublado";
  if (code === 3) return "Nublado";
  if (code === 45 || code === 48) return "Niebla";
  if (code >= 51 && code <= 57) return "Llovizna";
  if (code === 65 || code === 67 || code === 82) return "Lluvia fuerte";
  if (code >= 61 && code <= 67) return "Lluvia";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "Nieve";
  if (code === 80 || code === 81) return "Chubascos";
  if (code === 95) return "Tormenta";
  if (code === 96 || code === 99) return "Tormenta con granizo";
  return "";
}

/** Every light/dimmable that is currently on, with its primary actuator key —
 * the write set for "All off". */
function litLights(devices: Device[]): { device: Device; key: string; off: boolean | number }[] {
  const out: { device: Device; key: string; off: boolean | number }[] = [];
  for (const device of devices) {
    if (device.deviceCategory !== "light" && device.deviceCategory !== "dimmable-light") continue;
    const primary = deviceChannels(device).find((channel) => channel.role === "actuator");
    if (!primary) continue;
    const on = primary.kind === "boolean" ? primary.value === true : (primary.value as number) > 0;
    if (on) out.push({ device: device, key: primary.key, off: primary.kind === "boolean" ? false : 0 });
  }
  return out;
}

/**
 * The house bar: date, whole-house lights answer (+ "All off"), live weather.
 * The greeting hero is gone — a control board doesn't say good afternoon, it
 * tells you whether the house is settled.
 */
class HomeStatusClass extends Component<HomeStatusState> {
  private dayTimer?: number;
  private weatherTimer?: number;
  private unsubscribeDevices?: () => void;
  private unsubscribeAgenda?: () => void;

  mount() {
    // A second mount without an unmount (the view's `ready` can fire after a quick
    // navigation already replaced it) used to orphan the first store subscription:
    // it then ran against a dropped Bind on every resync and threw
    // "mount() has not been called", aborting the sync for the whole app.
    if (this.mounted) this.unmount();
    this.createBind({
      id: "home-status",
      template,
      bind: {
        ...this.baseState(),
        onAllLightsOff: () => this.allLightsOff(),
      },
    });

    // Date changes slowly; a 5-min tick is plenty to roll past midnight.
    this.dayTimer = window.setInterval(() => {
      this.bind.date = dateLabel();
      this.refreshToday();
    }, 5 * 60 * 1000);
    this.refreshToday();
    this.unsubscribeAgenda = bus.on("agenda:changed", () => this.refreshToday());

    this.applyLights(store.get("devices") || []);
    this.unsubscribeDevices = store.subscribe("devices", (devices) => this.applyLights(devices));

    this.refreshWeather();
    // Open-Meteo updates hourly at best; 15 min keeps the readout fresh without churn.
    this.weatherTimer = window.setInterval(() => this.refreshWeather(), 15 * 60 * 1000);
  }

  unmount() {
    if (this.dayTimer) window.clearInterval(this.dayTimer);
    if (this.weatherTimer) window.clearInterval(this.weatherTimer);
    this.unsubscribeDevices?.();
    this.unsubscribeAgenda?.();
    super.unmount();
  }

  private baseState(): Omit<HomeStatusState, "onAllLightsOff"> {
    return {
      date: dateLabel(),
      today: "",
      hasWeather: false,
      weatherIcon: "iconoir-cloud",
      temp: "—",
      conditions: "",
      range: "",
      lightsOn: 0,
      lightsLabel: "Todas las luces apagadas",
    };
  }

  /** The next agenda entry still ahead today, as one quiet line. Entries that already
   * started drop off; an all-day entry stays all day. A failed read just leaves the
   * line as it was (the agenda is a nicety here, never a blocker). */
  private async refreshToday() {
    try {
      const now = new Date();
      const key = dateKey(now);
      const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      const items = (await fetchAgenda(key, key))
        .filter((agenda) => agenda.status !== "cancelled" && agenda.start.slice(0, 10) === key)
        .filter((agenda) => agenda.all_day || agenda.start.length <= 10 || agenda.start.slice(11, 16) >= hhmm)
        .sort((first, second) => first.start.localeCompare(second.start));
      if (!this.mounted) return;
      const next = items[0];
      const more = items.length > 1 ? ` · y ${items.length - 1} más` : "";
      const line = !next ? "" : next.all_day || next.start.length <= 10 ? `Hoy: ${next.title}${more}` : `Hoy ${next.start.slice(11, 16)} · ${next.title}${more}`;
      if (this.bind.today !== line) this.bind.today = line;
    } catch {
      /* keep the last line */
    }
  }

  private applyLights(devices: Device[]) {
    if (!this.mounted) return;
    const count = litLights(devices).length;
    this.bind.lightsOn = count;
    this.bind.lightsLabel = count === 0 ? "Todas las luces apagadas" : count === 1 ? "1 luz encendida" : `${count} luces encendidas`;
  }

  /** One tap on the way out. Fires the same channel-addressed writes the tiles
   * use; the WS `device-update` broadcasts refresh every tile + this count. */
  private async allLightsOff() {
    const targets = litLights(store.get("devices") || []);
    if (!targets.length) return;
    const results = await Promise.allSettled(
      targets.map(({ device, key, off }) => setServerChannel(device.id, key, off)),
    );
    const failed = results.filter(
      (promiseSettledResult) => promiseSettledResult.status === "rejected" || (promiseSettledResult.status === "fulfilled" && !(promiseSettledResult.value as any)?.success),
    ).length;
    if (failed) {
      showToaster({
        message: failed === 1 ? "1 luz no respondió: sigue encendida" : `${failed} luces no respondieron: siguen encendidas`,
        from: "bottom",
        timer: 3000,
      });
    }
  }

  private async refreshWeather() {
    const weather = await getWeather();
    if (!this.mounted || !weather) return;
    this.applyWeather(weather);
  }

  /** Push the forecast onto the bind (scalar reassignment — leaf interpolations +
   * the :if gate re-render on assignment). */
  private applyWeather(weather: Weather) {
    this.bind.weatherIcon = weatherIcon(weather.code);
    this.bind.temp = `${weather.currentTemp}°`;
    this.bind.conditions = weatherText(weather.code) || weather.description;
    this.bind.range = `Máx. ${weather.maxTemp}° · Mín. ${weather.minTemp}°`;
    this.bind.hasWeather = true;
  }
}

export const HomeStatus = new HomeStatusClass();
