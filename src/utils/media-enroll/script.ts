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
