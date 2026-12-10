import { blobToWav16k } from "../../utils/audio-wav";
import { currentUser } from "../../utils/auth";
import { VOICE_SCRIPT } from "../../utils/media-enroll/script";
import { VoiceSession } from "../../utils/media-enroll/voice-session";
import { speakHouse } from "../../utils/media-enroll/speak";
import { enrollVoiceprint, forgetVoiceprint, getVoiceprintSamples, speakerAvailable } from "../../utils/server/voice";
import type { HouseholdServiceClass } from "./household.service";
import { samplesText } from "./settings.words";

// Min mic peak (0..1) for a voice line to count — below this we ask the user to retry
// the same line instead of enrolling near-silence.
const MIN_VOICE_PEAK = 0.05;

/**
 * Voice ID (guided conversational enrollment). Enrollment is a short chat: the member reads
 * a request to Catalina, a live waveform shows the mic is hearing them, the sample is
 * enrolled, and Catalina answers back in her real voice. Each line adds one sample to
 * the running-mean profile; the script is phonetically varied for a richer print.
 */
export class VoiceEnroll {
  private session?: VoiceSession;

  constructor(private household: HouseholdServiceClass) {}

  private get state() {
    return this.household.state;
  }

  async refreshSamples() {
    // The Voice ID control only appears when the speaker-id service is up (the
    // feature's on/off switch); skip the sample lookup entirely when it's off.
    this.state.voiceIdEnabled = await speakerAvailable();
    const id = currentUser()?.id;
    // -1 = "still checking" (the head shows dots, not a false "not enrolled").
    this.state.voiceSamples =
      this.state.voiceIdEnabled && id ? await getVoiceprintSamples(id) : 0;
  }

  async start() {
    if (this.state.enrollActive) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.state.enrollMsg = "El micrófono necesita una conexión segura (https)";
      return;
    }
    const session = new VoiceSession();
    try {
      await session.open();
    } catch {
      this.state.enrollMsg = "No hay permiso para usar el micrófono";
      return;
    }
    this.session = session;
    this.state.enrollTotal = VOICE_SCRIPT.length;
    this.state.enrollStep = 1;
    this.state.enrollAsk = VOICE_SCRIPT[0].ask;
    this.state.enrollReply = "";
    this.state.enrollHint = "";
    this.state.enrollMsg = "";
    this.state.enrollPhase = "ready";
    this.state.enrollActive = true; // renders the conversation card + canvas
    // The canvas only exists once bindrjs has rendered the gated region — grab it on
    // the next frame and start the (session-long) waveform draw loop.
    requestAnimationFrame(() => {
      const canvas = document.getElementById("voice-wave") as HTMLCanvasElement | null;
      if (canvas) session.bindCanvas(canvas);
    });
  }

  /** Record + enroll the current line, then let Catalina reply and advance the script. */
  async recordLine() {
    const session = this.session;
    if (!session || this.state.enrollPhase !== "ready") return;
    const line = VOICE_SCRIPT[this.state.enrollStep - 1];
    const heard = await this.hear(session);
    if (!heard || !(await this.save(heard))) return;

    // Catalina answers the request out loud — the payoff that makes this feel like talking
    // to the house, not filling a form.
    this.state.enrollPhase = "reply";
    this.state.enrollReply = line.reply;
    await speakHouse(line.reply);
    this.advance();
  }

  /** The member's recording of the current line, or null when it has to be said again. */
  private async hear(session: VoiceSession): Promise<Blob | null> {
    this.state.enrollReply = "";
    this.state.enrollPhase = "recording";
    this.state.enrollHint = "Te escucho. Dilo como hablas normalmente.";
    let result;
    try {
      result = await session.recordLine();
    } catch {
      this.state.enrollHint = "";
      this.state.enrollMsg = "No se pudo grabar. Intenta otra vez";
      this.state.enrollPhase = "ready";
      return null;
    }
    // Near-silence → retry the same line rather than enrolling a dud sample.
    if (result.peak < MIN_VOICE_PEAK) {
      this.state.enrollHint = "Casi no te escuché. Habla un poco más fuerte y repite esta frase.";
      this.state.enrollPhase = "ready";
      return null;
    }
    return result.blob;
  }

  /** Adds the recording to the member's voice profile; false when the service refused it. */
  private async save(recording: Blob): Promise<boolean> {
    this.state.enrollPhase = "saving";
    this.state.enrollHint = "";
    try {
      const wav = await blobToWav16k(recording);
      const { samples } = await enrollVoiceprint(wav);
      this.state.voiceSamples = samples;
      return true;
    } catch (err: any) {
      this.state.enrollMsg = err?.message || "No se pudo registrar tu voz";
      this.state.enrollPhase = "ready";
      return false;
    }
  }

  private advance() {
    if (this.state.enrollStep >= this.state.enrollTotal) {
      this.state.enrollPhase = "done";
      this.state.enrollMsg = `Listo, tu voz quedó registrada (${samplesText(this.state.voiceSamples)}).`;
    } else {
      this.state.enrollStep += 1;
      this.state.enrollAsk = VOICE_SCRIPT[this.state.enrollStep - 1].ask;
      this.state.enrollPhase = "ready";
    }
  }

  /** Close a voice session — used by both "Cancel" mid-flow and "Done" at the end. */
  cancel() {
    this.session?.close();
    this.session = undefined;
    this.state.enrollActive = false;
    this.state.enrollPhase = "ready";
    this.state.enrollStep = 0;
    this.state.enrollAsk = "";
    this.state.enrollReply = "";
    this.state.enrollHint = "";
  }

  async forget() {
    try {
      await forgetVoiceprint();
      this.state.voiceSamples = 0;
      this.state.enrollMsg = "Tu voz se olvidó";
    } catch (err: any) {
      this.state.enrollMsg = err?.message || "No se pudo olvidar tu voz";
    }
  }
}
