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
            message: prop === 'name' ? 'Nombre guardado' : 'Cambio guardado',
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
      ms ? new Date(ms).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" }) : "";
    const texts: Record<string, string> = {
      none: "Sensor de pila: duerme entre lecturas, así que mide el cuarto directamente.",
      uncalibrated:
        "Todavía sin calibrar: usa el calor típico de un sensor como este. Presiona “Ya está en su lugar” " +
        "cuando esté en su sitio (o empieza solo después de una hora encendido).",
      off: `Apagado por un ciclo de calibración. Regresa ${at(cal.backAt) ? `como a las ${at(cal.backAt)}` : "en unos 15 minutos"}.`,
      measuring: `Calibrando: ciclo ${n + 1} de ${of}, calentándose otra vez después de estar apagado.`,
      done: `Calibrado en este lugar (${n} ${n === 1 ? "ciclo" : "ciclos"}).`,
      failed:
        `La calibración se detuvo: la temperatura del cuarto no dejó de cambiar (${n} de ${of} ciclos). ` +
        "Presiona “Ya está en su lugar” para intentar otra vez a una hora más tranquila.",
    };
    const waiting: Record<string, string> = {
      settling: `Calibrando: ${n} de ${of} ciclos, esperando a que el sensor se estabilice.`,
    };
    const calText =
      cal.state === "waiting" ? waiting[cal.why || "settling"] ?? waiting.settling : texts[cal.state] ?? "";
    const parts: string[] = [];
    if (Number.isFinite(Number(sensor.acc))) parts.push(`±${Number(sensor.acc).toFixed(1)} °C`);
    if (cal.state !== "none" && Number.isFinite(Number(cal.offset))) {
      parts.push(`se restan ${Number(cal.offset).toFixed(1)} °C del calor del propio sensor${cal.warming ? " (calentándose)" : ""}`);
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