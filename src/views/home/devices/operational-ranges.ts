/** The hours a device may run on its own: the sheet's list of ranges and the am/pm graph drawn from it. */
import { updateOverlayData } from "../../../components/overlay-modal/overlay-modal";
import { showToaster } from "../../../components/popup-message/popup-message";
import { submitDataChange } from "../../../utils/server-handler";
import { Device } from "./devices.model";

type GraphPoint = { label: string; decimal: string | number };
type GraphRange = { start: GraphPoint; end: GraphPoint };

const warn = (message: string) => showToaster({ from: "bottom", message, timer: 3000 });

function to12hLabelAndDecimal(hour24: number): GraphPoint {
  // Extract hour and minutes as integers
  const hourInt = Math.floor(hour24) % 24; // 0-23
  const minuteDecimal = hour24 - Math.floor(hour24);
  const minutes = Math.round(minuteDecimal * 60);

  // Convert to 12h hour for label
  let hour12 = hourInt % 12;
  if (hour12 === 0) hour12 = 12;

  // Format label with zero-padded HH:MM
  const labelHour = hour12.toString().padStart(2, "0");
  const labelMinutes = minutes.toString().padStart(2, "0");
  const label = `${labelHour}:${labelMinutes}`;

  // Decimal hour for graph (0 to 12 scale)
  const decimal = ((hourInt % 12) + minutes / 60).toFixed(2);

  return { label, decimal };
}

/** "HH:MM" as a decimal hour of the day. */
function hourOfDay(clock: string): number {
  const [hours, minutes] = clock.split(":").map(Number);
  return hours + minutes / 60;
}

/** One "HH:MM-HH:MM" range as the graph draws it: in the morning half, the
 * afternoon half, or cut at noon into one piece for each. */
function graphPieces(range: string): { am?: GraphRange; pm?: GraphRange } {
  const [startClock, endClock] = range.split("-");
  const start24 = hourOfDay(startClock);
  const end24 = hourOfDay(endClock);
  const whole = { start: to12hLabelAndDecimal(start24), end: to12hLabelAndDecimal(end24) };

  if (end24 <= 12) return { am: whole };
  if (start24 >= 12) return { pm: whole };
  return {
    am: { start: whole.start, end: { label: "12:00", decimal: 12 } },
    pm: { start: { label: "12:00", decimal: 0 }, end: whole.end },
  };
}

export function parseOperationalRanges(operationalRanges: string[]) {
  const rangesForGraph: { am: GraphRange[]; pm: GraphRange[] } = { am: [], pm: [] };
  operationalRanges.forEach((range) => {
    const { am, pm } = graphPieces(range);
    if (am) rangesForGraph.am.push(am);
    if (pm) rangesForGraph.pm.push(pm);
  });
  return rangesForGraph;
}

/** The sheet's two hour inputs as "HH:MM-HH:MM", or nothing (and a toast saying
 * why) when one is empty or the start is after the end. */
function typedRange(device: Device): string | null {
  const from = document.getElementById(device.id + "_operationalRangesFrom") as HTMLInputElement;
  const to = document.getElementById(device.id + "_operationalRangesTo") as HTMLInputElement;
  const start = from.value;
  const end = to.value;

  if (!start || !end) {
    warn("Falta la hora de inicio o la de fin");
    return null;
  }
  const startValue = parseInt(start.split(":").join(""));
  const endValue = parseInt(end.split(":").join(""));
  if (startValue > endValue) {
    warn("El horario no es válido: el inicio va antes que el fin");
    return null;
  }
  return [start, end].join("-");
}

/** Redraw the sheet's graph from the device's ranges and store them on the hub. */
function commitRanges(device: Device) {
  const parsedRanges = parseOperationalRanges(device.operationalRanges);
  updateOverlayData({ ...device, parsedRanges });
  submitDataChange(device.id, "devices", "operationalRanges", device.operationalRanges);
}

export function saveOperationalRanges(device: Device) {
  const range = typedRange(device);
  if (!range) return;
  device.operationalRanges.push(range);
  commitRanges(device);
}

export function removeOperationalRange(device: Device, index: any) {
  if (device.operationalRanges.length === 1) {
    device.operationalRanges = [];
  } else {
    device.operationalRanges.splice(index, 1);
  }
  commitRanges(device);
}
