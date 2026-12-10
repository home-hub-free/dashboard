import { currentUser } from "../../utils/auth";
import { FACE_POSES } from "../../utils/media-enroll/script";
import { FaceSession } from "../../utils/media-enroll/face-session";
import { enrollFace, forgetFace, getFaceSamples } from "../../utils/server/faces";
import { visionAvailable } from "../../utils/server/vision";
import type { HouseholdServiceClass } from "./household.service";
import { samplesText } from "./settings.words";

// How long a face pose must stay framed before the auto-capture countdown fires (ms).
const FACE_STEADY_MS = 500;

/**
 * Face ID (guided multi-angle enrollment). A live preview the member can actually see
 * themselves in (centred in an oval guide). We walk through a few poses, give
 * live coaching (lighting / face-in-frame), and capture one sample per pose. Where
 * the browser can detect faces we auto-capture once framed + steady; otherwise the
 * member taps Capture. The vision-service keeps the embeddings keyed to their id.
 */
export class FaceEnroll {
  private session?: FaceSession;
  private loop = 0;
  private steadySince = 0;
  private countTimer = 0;
  private busy = false; // a capture/countdown is in flight (don't double-fire)

  constructor(private household: HouseholdServiceClass) {}

  private get state() {
    return this.household.state;
  }

  async refreshSamples() {
    // The Face ID control + the People roster only appear when the vision-service is
    // up + routed — same on/off pattern as Voice ID.
    this.state.faceIdEnabled = await visionAvailable();
    this.state.peopleEnabled = this.state.faceIdEnabled;
    const id = currentUser()?.id;
    // -1 = "still checking" (the head shows dots, not a false "not enrolled").
    this.state.faceSamples =
      this.state.faceIdEnabled && id ? await getFaceSamples(id) : 0;
    if (this.state.peopleEnabled) {
      this.household.people.refresh();
      this.household.review.refresh();
      this.household.people.loadThresholds();
    }
  }

  async start() {
    if (this.state.faceActive) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.state.faceMsg = "La cámara necesita una conexión segura (https)";
      return;
    }
    // The <video> only exists once the gated region renders — flip active, then attach
    // the stream to it on the next frame.
    this.state.faceTotal = FACE_POSES.length;
    this.state.faceStep = 1;
    this.state.facePose = FACE_POSES[0].label;
    this.state.facePoseHint = FACE_POSES[0].hint;
    this.state.faceHint = "";
    this.state.faceMsg = "";
    this.state.faceReady = false;
    this.state.faceCount = 0;
    this.state.facePhase = "preview";
    this.state.faceActive = true;

    const session = new FaceSession();
    const video = await new Promise<HTMLVideoElement | null>((resolve) =>
      requestAnimationFrame(() => resolve(document.getElementById("face-cam") as HTMLVideoElement | null)),
    );
    if (!video) {
      this.state.faceMsg = "No se pudo abrir la vista de la cámara";
      this.state.faceActive = false;
      return;
    }
    try {
      await session.open(video);
    } catch {
      this.state.faceMsg = "No hay permiso para usar la cámara";
      this.state.faceActive = false;
      return;
    }
    this.session = session;
    this.state.faceAuto = session.hasDetector;
    this.runLoop();
  }

  /** Coaching/auto-capture loop: assess the frame ~5×/s, drive the ready ring, and —
   *  when a face stays framed and steady — count down and capture hands-free. */
  private runLoop() {
    window.clearInterval(this.loop);
    this.loop = window.setInterval(async () => {
      const session = this.session;
      if (!session || this.state.facePhase === "saving" || this.busy) return;
      const faceAssessment = await session.assess();
      // Write-if-changed: this ticks 5×/s and bindrjs runs the full change
      // pipeline even for identical values (audit D10).
      if (this.state.faceReady !== faceAssessment.faceOk) this.state.faceReady = faceAssessment.faceOk;
      if (this.state.faceHint !== faceAssessment.hint) this.state.faceHint = faceAssessment.hint;
      if (!session.hasDetector) return; // manual capture mode — no auto countdown
      if (faceAssessment.faceOk) {
        if (!this.steadySince) this.steadySince = performance.now();
        if (performance.now() - this.steadySince > FACE_STEADY_MS && this.state.faceCount === 0) {
          this.beginCountdown();
        }
      } else {
        this.steadySince = 0;
        this.cancelCountdown();
      }
    }, 200);
  }

  private beginCountdown() {
    window.clearInterval(this.countTimer);
    this.state.faceCount = 3;
    this.countTimer = window.setInterval(() => {
      // Abort if the face left the frame mid-count.
      if (!this.state.faceReady) {
        this.cancelCountdown();
        return;
      }
      this.state.faceCount -= 1;
      if (this.state.faceCount <= 0) {
        window.clearInterval(this.countTimer);
        this.countTimer = 0;
        void this.capturePose();
      }
    }, 700);
  }

  private cancelCountdown() {
    if (this.countTimer) {
      window.clearInterval(this.countTimer);
      this.countTimer = 0;
    }
    if (this.state.faceCount !== 0) this.state.faceCount = 0;
  }

  /** Capture the current pose (auto at end of countdown, or the manual Capture tap). */
  async capturePose() {
    const session = this.session;
    if (!session || this.busy || this.state.facePhase !== "preview") return;
    this.busy = true;
    this.cancelCountdown();
    this.steadySince = 0;
    this.state.facePhase = "saving";
    this.state.faceHint = "";
    try {
      const jpeg = await session.capture();
      const { samples } = await enrollFace(jpeg);
      this.state.faceSamples = samples;
    } catch (err: any) {
      this.state.faceMsg = err?.message || "No se pudo tomar la foto";
      this.state.facePhase = "preview";
      this.busy = false;
      return;
    }

    if (this.state.faceStep >= this.state.faceTotal) {
      window.clearInterval(this.loop);
      this.loop = 0;
      this.state.facePhase = "done";
      this.state.faceMsg = `Listo, tu cara quedó registrada (${samplesText(this.state.faceSamples)}).`;
      if (this.state.peopleEnabled) this.household.people.refresh();
    } else {
      this.state.faceStep += 1;
      const pose = FACE_POSES[this.state.faceStep - 1];
      this.state.facePose = pose.label;
      this.state.facePoseHint = pose.hint;
      this.state.faceReady = false;
      this.state.facePhase = "preview";
    }
    this.busy = false;
  }

  /** Close a face session — used by both "Cancel" mid-flow and "Done" at the end. */
  cancel() {
    window.clearInterval(this.loop);
    this.loop = 0;
    this.cancelCountdown();
    this.steadySince = 0;
    this.busy = false;
    this.session?.close();
    this.session = undefined;
    this.state.faceActive = false;
    this.state.facePhase = "preview";
    this.state.faceStep = 0;
    this.state.facePose = "";
    this.state.facePoseHint = "";
    this.state.faceHint = "";
    this.state.faceReady = false;
    this.state.faceCount = 0;
  }

  async forget() {
    try {
      await forgetFace();
      this.state.faceSamples = 0;
      this.state.faceMsg = "Tu cara se olvidó";
    } catch (err: any) {
      this.state.faceMsg = err?.message || "No se pudo olvidar tu cara";
    }
  }
}
