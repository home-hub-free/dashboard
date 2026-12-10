import { SpeechWatch } from "./speech-watch";
import { drawWaveform } from "./waveform";

export type RecordResult = { blob: Blob; mimeType: string; peak: number };

/**
 * One open microphone for a whole voice-enrollment session: a live analyser feeds
 * both the on-canvas waveform and the voice-activity auto-stop, and each line is
 * recorded off the *same* stream so we never re-prompt for mic permission mid-chat.
 */
export class VoiceSession {
  private stream!: MediaStream;
  private ctx!: AudioContext;
  private analyser!: AnalyserNode;
  private buf!: Uint8Array;
  private raf = 0;
  private canvas: HTMLCanvasElement | null = null;
  private recording = false;

  async open(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const AC: typeof AudioContext =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    this.ctx = new AC();
    if (this.ctx.state === "suspended") await this.ctx.resume().catch(() => {});
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.6;
    this.buf = new Uint8Array(this.analyser.fftSize);
    src.connect(this.analyser);
  }

  /** Attach the live <canvas> and begin the draw loop (runs for the whole session). */
  bindCanvas(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    cancelAnimationFrame(this.raf);
    const draw = () => {
      this.raf = requestAnimationFrame(draw);
      this.render();
    };
    draw();
  }

  /** Instantaneous mic level, 0..1 (RMS of the time-domain signal). */
  level(): number {
    this.analyser.getByteTimeDomainData(this.buf as any);
    let sum = 0;
    for (let index = 0; index < this.buf.length; index++) {
      const level = (this.buf[index] - 128) / 128;
      sum += level * level;
    }
    return Math.sqrt(sum / this.buf.length);
  }

  private render() {
    const canvas = this.canvas;
    if (!canvas) return;
    this.analyser.getByteTimeDomainData(this.buf as any);
    drawWaveform(canvas, this.buf, this.recording);
  }

  setRecording(on: boolean) {
    this.recording = on;
  }

  /**
   * Record one line off the open stream. Stops automatically once the speaker goes
   * quiet (after they've actually said something), so it feels like a conversation —
   * not "talk for exactly N seconds". Capped/floored so a clip is always usable.
   */
  recordLine(opts: { maxMs?: number; minMs?: number; silenceMs?: number } = {}): Promise<RecordResult> {
    const limits = { maxMs: opts.maxMs ?? 7000, minMs: opts.minMs ?? 1400, silenceMs: opts.silenceMs ?? 900 };

    return new Promise((resolve, reject) => {
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(this.stream);
      } catch (error) {
        return reject(error);
      }
      const chunks: Blob[] = [];
      const watch = new SpeechWatch(limits);
      this.setRecording(true);

      const tick = window.setInterval(() => {
        if (watch.heard(this.level())) stop();
      }, 60);

      const stop = () => {
        window.clearInterval(tick);
        if (recorder.state === "recording") recorder.stop();
      };
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = () => {
        this.setRecording(false);
        resolve({ blob: new Blob(chunks, { type: recorder.mimeType || "audio/webm" }), mimeType: recorder.mimeType, peak: watch.peak });
      };
      recorder.onerror = (error: any) => {
        window.clearInterval(tick);
        this.setRecording(false);
        reject(error?.error || new Error("recorder error"));
      };
      recorder.start();
    });
  }

  close() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.canvas = null;
    try {
      this.stream?.getTracks().forEach((track) => track.stop());
    } catch {}
    try {
      this.ctx?.close();
    } catch {}
  }
}
