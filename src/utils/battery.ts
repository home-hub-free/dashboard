/** A battery board's level as the dashboard draws it (the sensor chip, its sheet and «Baterías»): the %, an icon that shows the level, and
 * whether it needs a look (low ≤ 20%, or the charger reports a fault). */
export function batteryGlance(sensor: { battery?: number; chargerFault?: boolean }): { text: string; icon: string; state: string } {
  const pct = Number(sensor.battery);
  if (sensor.battery === undefined || sensor.battery === null || !Number.isFinite(pct) || pct < 0) {
    return { text: "", icon: "", state: "" };
  }
  const icon =
    sensor.chargerFault ? "iconoir-battery-warning"
    : pct >= 88 ? "iconoir-battery-full"
    : pct >= 63 ? "iconoir-battery-75"
    : pct >= 38 ? "iconoir-battery-50"
    : pct > 20 ? "iconoir-battery-25"
    : "iconoir-battery-empty";
  return { text: `${Math.round(pct)}%`, icon, state: sensor.chargerFault ? "fault" : pct <= 20 ? "low" : "" };
}
