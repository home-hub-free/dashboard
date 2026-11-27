import { showToaster } from "../../../components/popup-message/popup-message";
import { submitDataChange } from "../../../utils/server-handler";
import { ClimateCal, Sensor } from "./sensors.model";

export class SensorsServiceClass {
  constructor () {}

  /** Debounced like the device twin — the rename field fires per keystroke. */
  private savePropTimers = new Map<string, ReturnType<typeof setTimeout>>();

  saveProp(data: any, prop: string) {
    let element: HTMLInputElement | null = document.getElementById(data.id + `_${prop}`) as HTMLInputElement;
    let value: any = element?.value;
    if (prop === 'manual') {
      value = !element.checked;
    }
    if (element && value !== undefined) {
      const key = `${data.id}:${prop}`;
      const pending = this.savePropTimers.get(key);
      if (pending) clearTimeout(pending);
      this.savePropTimers.set(key, setTimeout(() => {
        this.savePropTimers.delete(key);
        submitDataChange(data.id, 'sensors', prop, value).then(() => {
          showToaster({
            from: 'bottom',
            message: `Saved sensor ${prop}`,
            timer: 2000
          });
        });
      }, 450));
    }
  }

  formatSensorsValues(sensors: Sensor[]) {
    sensors.forEach((sensor) => {
      switch (sensor.sensorType) {
        case 'temp/humidity':
          this.formatTempHumiditySensor(sensor);
      }
    })
  } 

  /** The climate sensor sheet's calibration sentence and ± line; both "" for a
   * sensor that doesn't self-calibrate (no `cal` — DHT boards, old firmware). */
  climateCalText(sensor: Sensor): { calText: string; accLine: string } {
    const cal: ClimateCal | undefined = sensor.cal;
    if (!cal) return { calText: "", accLine: "" };
    const n = cal.n ?? 0;
    const of = cal.of ?? 3;
    const at = (ms?: number) =>
      ms ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
    const texts: Record<string, string> = {
      none: "Battery board: it sleeps between readings, so it reads the room directly.",
      uncalibrated:
        "Not calibrated yet: using a typical board's heat. Press Placed here once it's at its spot " +
        "(or it starts by itself after an hour on).",
      off: `Switched off for a calibration cycle — back around ${at(cal.backAt) || "15 minutes from now"}.`,
      measuring: `Calibrating — cycle ${n + 1} of ${of}, warming back up after its off time.`,
      done: `Calibrated at this spot (${n} cycles).`,
      failed:
        `Calibration stopped: the room's temperature kept changing (${n} of ${of} cycles done). ` +
        "Press Placed here to try again at a quieter time.",
    };
    const waiting: Record<string, string> = {
      settling: `Calibrating — ${n} of ${of} cycles done, waiting for the board to settle.`,
    };
    const calText =
      cal.state === "waiting" ? waiting[cal.why || "settling"] ?? waiting.settling : texts[cal.state] ?? "";
    const parts: string[] = [];
    if (Number.isFinite(Number(sensor.acc))) parts.push(`±${Number(sensor.acc).toFixed(1)} °C`);
    if (cal.state !== "none" && Number.isFinite(Number(cal.offset))) {
      parts.push(`${Number(cal.offset).toFixed(1)} °C of board heat removed${cal.warming ? " (warming up)" : ""}`);
    }
    return { calText, accLine: parts.join(" · ") };
  }

  private formatTempHumiditySensor(sensor: Sensor) {
    // Only the raw "t:h" wire format needs formatting — an already-formatted
    // value (object) must pass through untouched, not crash on .split.
    if (typeof sensor.value !== 'string') return;
    const [temperature, humidity] = sensor.value.split(':');
    sensor.value = {
      temperature: parseFloat(temperature) + ' °C',
      humidity: parseFloat(humidity) + ' %',
    };
  }
}

export const SensorsService = new SensorsServiceClass();