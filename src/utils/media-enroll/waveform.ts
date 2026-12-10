/** Read a design token off :root so canvas drawing honours the theme (DESIGN §1). */
function token(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

// Small canvas helper — rounded rect path (older Safari lacks roundRect()).
function roundRect(context: CanvasRenderingContext2D, left: number, top: number, width: number, height: number, radius: number) {
  const rr = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(left + rr, top);
  context.arcTo(left + width, top, left + width, top + height, rr);
  context.arcTo(left + width, top + height, left, top + height, rr);
  context.arcTo(left, top + height, left, top, rr);
  context.arcTo(left, top, left + width, top, rr);
  context.closePath();
}

/** Paint one frame of the live waveform: the mic's time-domain `samples` as 40
 * centred, mirrored bars, in the accent colour while a line is being recorded. */
export function drawWaveform(canvas: HTMLCanvasElement, samples: Uint8Array, recording: boolean) {
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth || 280;
  const height = canvas.clientHeight || 56;
  if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
    canvas.width = width * dpr;
    canvas.height = height * dpr;
  }
  const context = canvas.getContext("2d")!;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);

  const bars = 40;
  const gap = 3;
  const bw = (width - gap * (bars - 1)) / bars;
  const accent = recording ? token("--color-primary", "#9caf88") : token("--color-text-tertiary", "#b0a89c");
  context.fillStyle = accent;
  const step = Math.floor(samples.length / bars);
  for (let index = 0; index < bars; index++) {
    // peak amplitude of this bucket → a centered, mirrored bar
    let peak = 0;
    for (let inner = 0; inner < step; inner++) {
      const level = Math.abs((samples[index * step + inner] - 128) / 128);
      if (level > peak) peak = level;
    }
    const idle = recording ? 0.04 : 0.02;
    const amp = Math.max(idle, Math.min(1, peak * 1.6));
    const bh = amp * (height - 4);
    const left = index * (bw + gap);
    const top = (height - bh) / 2;
    const radius = Math.min(bw / 2, 3);
    roundRect(context, left, top, bw, bh, radius);
    context.fill();
  }
}
