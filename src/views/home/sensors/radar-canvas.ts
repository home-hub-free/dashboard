/** The radar bins picture: one bar per gate with its two thresholds, drawn straight onto the sheet's canvas. */
import type { SensorBins } from "../../../utils/server-handler";

const MAX_DB = 95; // the LD2402's documented threshold range is 0..95 dB

function toDb(raw: number): number {
  if (!raw || raw <= 1) return 0;
  const db = 10 * Math.log10(raw);
  return Math.min(Math.max(db, 0), MAX_DB);
}

function cssColor(el: HTMLElement, name: string, fallback: string): string {
  const value = getComputedStyle(el).getPropertyValue(name).trim();
  return value || fallback;
}

function prepare(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 300;
  const height = canvas.clientHeight || 180;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

export function drawStatus(canvas: HTMLCanvasElement, message: string) {
  const ctx = prepare(canvas);
  if (!ctx) return;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = cssColor(canvas, "--color-text-tertiary", "#8d8578");
  ctx.font = "12px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(message, width / 2, height / 2);
}

/** The picture's colors, read off the theme the canvas sits in. */
type Palette = { quiet: string; micro: string; hot: string; ok: string; text: string; faint: string; grid: string };

function paletteOf(canvas: HTMLCanvasElement): Palette {
  return {
    quiet: cssColor(canvas, "--color-secondary", "#7d9ab5"), // stone blue
    micro: cssColor(canvas, "--color-warning", "#d98e36"), // honey
    hot: cssColor(canvas, "--color-error", "#d95f4c"), // brick
    ok: cssColor(canvas, "--color-success", "#74a980"), // sage
    text: cssColor(canvas, "--color-text-secondary", "#cdc3b2"),
    faint: cssColor(canvas, "--color-text-tertiary", "#8d8578"),
    grid: cssColor(canvas, "--color-border", "#322c26"),
  };
}

const PAD_LEFT = 26, PAD_RIGHT = 6, PAD_TOP = 22, PAD_BOTTOM = 18;
const BAR_GAP = 3;

/** Where the bars go: the plot inside its padding, and each gate's bar in it. */
type Plot = { width: number; height: number; count: number; barWidth: number };

function plotOf(canvas: HTMLCanvasElement, frame: SensorBins): Plot {
  const width = canvas.clientWidth - PAD_LEFT - PAD_RIGHT;
  const count = frame.bins.length || 14;
  return {
    width,
    height: canvas.clientHeight - PAD_TOP - PAD_BOTTOM,
    count,
    barWidth: (width - BAR_GAP * (count - 1)) / count,
  };
}

const barLeft = (plot: Plot, index: number) => PAD_LEFT + index * (plot.barWidth + BAR_GAP);
const topFor = (plot: Plot, db: number) => PAD_TOP + plot.height * (1 - db / MAX_DB);

type Brush = { ctx: CanvasRenderingContext2D; plot: Plot; colors: Palette };

function drawGrid({ ctx, plot, colors }: Brush) {
  ctx.font = "9px sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (const db of [0, 30, 60, 90]) {
    const top = topFor(plot, db);
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD_LEFT, top);
    ctx.lineTo(PAD_LEFT + plot.width, top);
    ctx.stroke();
    ctx.fillStyle = colors.faint;
    ctx.fillText(String(db), PAD_LEFT - 4, top);
  }
}

/** A threshold mark across one bar. */
function drawMark({ ctx, plot }: Brush, left: number, db: number) {
  ctx.beginPath();
  ctx.moveTo(left, topFor(plot, db));
  ctx.lineTo(left + plot.barWidth, topFor(plot, db));
  ctx.stroke();
}

function drawBar(brush: Brush, frame: SensorBins, index: number) {
  const { ctx, plot, colors } = brush;
  const left = barLeft(plot, index);
  const energy = toDb(frame.bins[index]);
  const thrMotion = toDb(frame.thr_motion[index]);
  const thrMicro = toDb(frame.thr_micro[index]);

  // Bar, colored by which threshold it clears (what the radar would act on).
  ctx.fillStyle =
    thrMotion && energy >= thrMotion ? colors.hot :
    thrMicro && energy >= thrMicro ? colors.micro :
    colors.quiet;
  const top = topFor(plot, energy);
  ctx.fillRect(left, top, plot.barWidth, PAD_TOP + plot.height - top);

  // Threshold marks: motion solid, micro-motion dashed.
  if (thrMotion) {
    ctx.strokeStyle = colors.text;
    ctx.setLineDash([]);
    ctx.lineWidth = 1.5;
    drawMark(brush, left, thrMotion);
  }
  if (thrMicro) {
    ctx.strokeStyle = colors.faint;
    ctx.setLineDash([3, 2]);
    ctx.lineWidth = 1;
    drawMark(brush, left, thrMicro);
    ctx.setLineDash([]);
  }
}

/** Distance labels every other gate (gate i spans (i..i+1) × gate_m meters). */
function drawDistances({ ctx, plot, colors }: Brush, frame: SensorBins) {
  const gateM = frame.gate_m || 0.7;
  ctx.fillStyle = colors.faint;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (let index = 1; index < plot.count; index += 2) {
    const middle = barLeft(plot, index) + plot.barWidth / 2;
    ctx.fillText(`${((index + 1) * gateM).toFixed(1)}m`, middle, PAD_TOP + plot.height + 4);
  }
}

/** Header: presence dot + target distance + frame age. */
function drawHeader({ ctx, colors }: Brush, frame: SensorBins) {
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = "11px sans-serif";
  const present = frame.presence === 1 || frame.ot1 === 1;
  ctx.fillStyle = present ? colors.ok : colors.faint;
  ctx.beginPath();
  ctx.arc(PAD_LEFT + 4, PAD_TOP / 2, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = colors.text;
  const dist = frame.dist_mm > 0 ? ` · a ${(frame.dist_mm / 1000).toFixed(1)} m` : "";
  const age = frame.age_ms >= 0 ? ` · hace ${(frame.age_ms / 1000).toFixed(1)} s` : "";
  ctx.fillText(`${present ? "hay alguien" : "vacío"}${dist}${age}`, PAD_LEFT + 14, PAD_TOP / 2);
}

export function drawBins(canvas: HTMLCanvasElement, frame: SensorBins) {
  const ctx = prepare(canvas);
  if (!ctx) return;
  const brush: Brush = { ctx, plot: plotOf(canvas, frame), colors: paletteOf(canvas) };

  ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  drawGrid(brush);
  for (let index = 0; index < brush.plot.count; index++) drawBar(brush, frame, index);
  drawDistances(brush, frame);
  drawHeader(brush, frame);
}
