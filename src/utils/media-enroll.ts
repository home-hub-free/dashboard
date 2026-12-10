// Media plumbing for the guided Voice ID / Face ID enrollment in Settings.
//
// The settings view only orchestrates *what* to capture and *when*; the low-level
// mechanics — holding a single mic/camera stream open for a whole session, drawing
// a live waveform, voice-activity auto-stop, brightness/face checks, snapshotting a
// frame, and giving Catalina her voice — all live here so the service stays readable.
//
// bindrjs renders fine-grained: a <canvas>/<video> inside a stable `:if` region is
// NOT recreated when sibling `${}` text or `:class` toggles change. So we open ONE
// stream per session, hand the live element to a session object once, and let it draw
// directly to the DOM while the service flips interpolated copy around it.

import { synthesizeSpeech } from "./server-handler";

// ── Spanish enrollment script ────────────────────────────────────────────────
// Each line is framed as a natural request to Catalina, so enrollment feels like a short
// chat instead of reading a card aloud. The set is chosen for phonetic spread — every
// vowel, the tap/trill r ("regar"/"recuérdame"), ñ ("mañana"), ll ("pasillo"/"llover"),
// ch ("chimenea"), soft/hard g, and b/v — which is what gives a speaker-embedding the
// most to work with. `reply` is what Catalina says back (real TTS), so the user
// hears the house respond to each request.
export type VoiceLine = { ask: string; reply: string };
export const VOICE_SCRIPT: VoiceLine[] = [
  {
    ask: "Catalina, enciende la luz del pasillo y sube las persianas.",
    reply: "Listo, encendí la luz del pasillo y subí las persianas.",
  },
  {
    ask: "¿Qué temperatura hace en la cocina ahora mismo?",
    reply: "En la cocina hay veintitrés grados, un ambiente muy agradable.",
  },
  {
    ask: "Por favor, baja el volumen y apaga la chimenea.",
    reply: "Claro, bajé el volumen y apagué la chimenea.",
  },
  {
    ask: "Recuérdame regar las plantas mañana temprano.",
    reply: "Hecho, te recordaré regar las plantas mañana temprano.",
  },
  {
    ask: "¿Va a llover hoy? Cierra las ventanas si empieza a llover.",
    reply: "Según el pronóstico puede llover; cerraré las ventanas si hace falta.",
  },
];

// ── Face poses ───────────────────────────────────────────────────────────────
// A short multi-angle sweep so the gallery captures the face beyond a single flat
// front shot — the difference between "recognises you head-on under this light" and
// "recognises you walking through a doorway". Each pose is one captured sample.
export type FacePose = { key: string; label: string; hint: string; icon: string };
export const FACE_POSES: FacePose[] = [
  { key: "front", label: "Mira al frente", hint: "Centra tu cara dentro del óvalo.", icon: "iconoir-user" },
  { key: "left", label: "Voltea un poco a la izquierda", hint: "Despacio, sin salirte del óvalo.", icon: "iconoir-arrow-left" },
  { key: "right", label: "Ahora un poco a la derecha", hint: "Sin subir ni bajar la barbilla.", icon: "iconoir-arrow-right" },
  { key: "up", label: "Levanta un poco la barbilla", hint: "Como si vieras a lo lejos.", icon: "iconoir-arrow-up" },
  { key: "closer", label: "Acércate un poco", hint: "Que tu cara llene el óvalo.", icon: "iconoir-frame-alt-empty" },
];

// ── Shared helpers ───────────────────────────────────────────────────────────

/** Read a design token off :root so canvas drawing honours the theme (DESIGN §1). */
function token(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

/** Play Catalina's reply in her real voice (tts-service); fall back to the browser's own
 *  speech synth if the box TTS is down so the conversation never goes silent. Resolves
 *  when playback finishes (or immediately if nothing can speak).
 *
 *  HARD TIMEOUT: speech here is the payoff, never the contract — the enrollment flow
 *  awaits this between script lines, and a phone's speechSynthesis fallback can fail to fire
 *  onend/onerror when the box TTS is down. Race against a
 *  text-scaled timer so a mute/hung voice can only ever cost seconds, not the flow. */
export async function speakHouse(text: string): Promise<void> {
  const ceilingMs = Math.min(12_000, 1500 + text.length * 90);
  await Promise.race([
    (async () => {
      try {
        const blob = await synthesizeSpeech(text);
        if (blob && blob.size > 0) {
          await playBlob(blob);
          return;
        }
      } catch {
        /* fall through to the browser voice */
      }
      await browserSpeak(text);
    })(),
    new Promise<void>((resolve) => setTimeout(resolve, ceilingMs)),
  ]);
}

function playBlob(blob: Blob): Promise<void> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    const done = () => {
      URL.revokeObjectURL(url);
      resolve();
    };
    audio.onended = done;
    audio.onerror = done;
    audio.play().catch(() => done()); // autoplay blocked → don't hang the flow
  });
}

function browserSpeak(text: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const synth = window.speechSynthesis;
      if (!synth) return resolve();
      const utterance = new SpeechSynthesisUtterance(text);
      const es = synth.getVoices().find((voice) => /^es(-|_|$)/i.test(voice.lang));
      if (es) utterance.voice = es;
      utterance.lang = es?.lang || "es-MX";
      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      synth.cancel();
      synth.speak(utterance);
    } catch {
      resolve();
    }
  });
}

// ── Voice session ────────────────────────────────────────────────────────────

export type RecordResult = { blob: Blob; mimeType: string; peak: number };

/**
 * One open microphone for a whole voice-enrollment session: a live analyser feeds
 * both the on-canvas waveform and the voice-activity auto-stop, and each line is
 * recorded off the *same* stream so we never re-prompt for mic permission mid-chat.
 */
export class VoiceSession {
  private stream!: MediaStream;
  private ctx!: AudioContext;
  private analyser!: Analyser;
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

    this.analyser.getByteTimeDomainData(this.buf as any);
    const bars = 40;
    const gap = 3;
    const bw = (width - gap * (bars - 1)) / bars;
    const accent = this.recording ? token("--color-primary", "#9caf88") : token("--color-text-tertiary", "#b0a89c");
    context.fillStyle = accent;
    const step = Math.floor(this.buf.length / bars);
    for (let index = 0; index < bars; index++) {
      // peak amplitude of this bucket → a centered, mirrored bar
      let peak = 0;
      for (let inner = 0; inner < step; inner++) {
        const level = Math.abs((this.buf[index * step + inner] - 128) / 128);
        if (level > peak) peak = level;
      }
      const idle = this.recording ? 0.04 : 0.02;
      const amp = Math.max(idle, Math.min(1, peak * 1.6));
      const bh = amp * (height - 4);
      const left = index * (bw + gap);
      const top = (height - bh) / 2;
      const radius = Math.min(bw / 2, 3);
      roundRect(context, left, top, bw, bh, radius);
      context.fill();
    }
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
    const maxMs = opts.maxMs ?? 7000;
    const minMs = opts.minMs ?? 1400;
    const silenceMs = opts.silenceMs ?? 900;
    const VOICE = 0.06; // RMS above this counts as speech

    return new Promise((resolve, reject) => {
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(this.stream);
      } catch (error) {
        return reject(error);
      }
      const chunks: Blob[] = [];
      let peak = 0;
      let spoke = false;
      let quietSince = 0;
      const t0 = performance.now();
      this.setRecording(true);

      const tick = window.setInterval(() => {
        const lvl = this.level();
        if (lvl > peak) peak = lvl;
        const now = performance.now();
        const elapsed = now - t0;
        if (lvl > VOICE) {
          spoke = true;
          quietSince = 0;
        } else if (spoke) {
          if (!quietSince) quietSince = now;
        }
        const silentLongEnough = spoke && quietSince && now - quietSince > silenceMs;
        if (elapsed > maxMs || (silentLongEnough && elapsed > minMs)) stop();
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
        resolve({ blob: new Blob(chunks, { type: recorder.mimeType || "audio/webm" }), mimeType: recorder.mimeType, peak });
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

type Analyser = AnalyserNode;

// ── Face session ─────────────────────────────────────────────────────────────

export type FaceAssessment = {
  faceOk: boolean; // a face is present + reasonably framed (only meaningful when hasDetector)
  brightnessOk: boolean;
  hint: string; // live coaching for the user, "" when all good
};

/**
 * One open camera for a whole face-enrollment session. Drives a live <video> preview
 * (so the user actually sees themselves in the oval guide instead of trusting a blind
 * snapshot) and, where the browser supports it, uses the Shape-Detection FaceDetector
 * to confirm a face is in frame before we capture — degrading to a brightness check +
 * manual capture when it isn't available.
 */
export class FaceSession {
  private stream!: MediaStream;
  private video!: HTMLVideoElement;
  private detector: any = null;
  readonly hasDetector: boolean = typeof (window as any).FaceDetector === "function";

  async open(video: HTMLVideoElement): Promise<void> {
    this.video = video;
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    video.srcObject = this.stream;
    video.muted = true;
    (video as any).playsInline = true;
    await video.play().catch(() => {});
    if (this.hasDetector) {
      try {
        this.detector = new (window as any).FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
      } catch {
        this.detector = null;
      }
    }
  }

  /** Coaching read on the current frame: is a face present, is there enough light. */
  async assess(): Promise<FaceAssessment> {
    const brightness = this.brightness();
    const brightnessOk = brightness > 0.18;
    // Without a detector we can't honestly assert the face is framed, so `faceOk`
    // stays false (the oval is a passive guide + manual capture); the brightness
    // coaching below still applies in that mode.
    let faceOk = false;
    let coverageHint = "";
    if (this.detector) {
      try {
        const faces = await this.detector.detect(this.video);
        if (!faces.length) {
          faceOk = false;
        } else {
          const box = faces[0].boundingBox;
          const frac = box.width / (this.video.videoWidth || 1);
          if (frac < 0.22) {
            faceOk = false;
            coverageHint = "Acércate un poco.";
          } else if (frac > 0.85) {
            faceOk = false;
            coverageHint = "Aléjate un poco.";
          } else {
            faceOk = true;
          }
        }
      } catch {
        faceOk = true; // detector hiccup → don't block the user
      }
    }
    let hint = "";
    if (!brightnessOk) hint = "Busca más luz para tu cara.";
    else if (this.detector && !faceOk) hint = coverageHint || "No veo bien tu cara. Céntrala en el óvalo.";
    return { faceOk: faceOk && brightnessOk, brightnessOk, hint };
  }

  /** Average luminance of a downscaled frame, 0..1 — a cheap "is it too dark" gauge. */
  private brightness(): number {
    const element = document.createElement("canvas");
    element.width = 32;
    element.height = 24;
    const context = element.getContext("2d")!;
    try {
      context.drawImage(this.video, 0, 0, element.width, element.height);
    } catch {
      return 1;
    }
    const { data } = context.getImageData(0, 0, element.width, element.height);
    let sum = 0;
    for (let index = 0; index < data.length; index += 4) {
      sum += (data[index] * 0.299 + data[index + 1] * 0.587 + data[index + 2] * 0.114) / 255;
    }
    return sum / (data.length / 4);
  }

  /** Snapshot the current preview frame as a JPEG to enroll. */
  capture(): Promise<Blob> {
    const width = this.video.videoWidth || 640;
    const height = this.video.videoHeight || 480;
    const element = document.createElement("canvas");
    element.width = width;
    element.height = height;
    element.getContext("2d")!.drawImage(this.video, 0, 0, width, height);
    return new Promise<Blob>((resolve, reject) =>
      element.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No se pudo tomar la foto"))), "image/jpeg", 0.92),
    );
  }

  close() {
    try {
      this.stream?.getTracks().forEach((track) => track.stop());
    } catch {}
    if (this.video) this.video.srcObject = null;
  }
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
