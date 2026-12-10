import { triageFaceReview } from "../../utils/server/face-review";
import type { FaceReview } from "./face-review";

/**
 * "Clean up" — discard the cards nobody could identify.
 * A long-ignored queue is mostly crops with no clear face. The service re-judges every thumbnail against the
 * same gate it holds live faces to, a time-budgeted slice per call; we loop
 * until it reports complete, show the count, and apply ONLY on an explicit
 * second tap. Recurring people are never listed (service-side rule).
 */
export class ReviewCleanup {
  constructor(private review: FaceReview) {}

  private get state() {
    return this.review.state;
  }

  private run = 0; // bumps on cancel/close so a stale loop stops itself

  async scan() {
    if (this.state.cleanPhase === "scanning" || this.state.cleanPhase === "applying") return;
    const run = ++this.run;
    this.state.cleanPhase = "scanning";
    this.state.cleanMsg = "";
    this.state.cleanScanned = 0;
    this.state.cleanTotal = this.state.reviewCount;
    this.state.cleanDiscard = 0;
    try {
      for (;;) {
        const triage = await triageFaceReview(false);
        if (run !== this.run) return; // cancelled meanwhile
        this.state.cleanTotal = triage.total;
        this.state.cleanScanned = triage.scanned;
        this.state.cleanDiscard = triage.discard.length;
        this.state.cleanKept = triage.kept + triage.kept_recurring;
        if (triage.complete) break;
        if (triage.pending === 0) {
          // Nothing left to judge but some cards couldn't be (face engine down).
          this.state.cleanPhase = "";
          this.state.cleanMsg = `${triage.unjudged === 1 ? "1 foto no se pudo revisar" : `${triage.unjudged} fotos no se pudieron revisar`} por ahora. Intenta más tarde`;
          return;
        }
      }
      this.state.cleanPhase = this.state.cleanDiscard > 0 ? "ready" : "";
      if (this.state.cleanDiscard === 0)
        this.state.cleanMsg = "Todas las fotos por revisar tienen una cara clara. No hay nada que limpiar";
    } catch (err: any) {
      if (run !== this.run) return;
      this.state.cleanPhase = "";
      this.state.cleanMsg = err?.message || "No se pudieron revisar las fotos";
    }
  }

  async apply() {
    if (this.state.cleanPhase !== "ready") return;
    const run = ++this.run;
    this.state.cleanPhase = "applying";
    try {
      const triage = await triageFaceReview(true);
      if (run !== this.run) return;
      this.state.cleanPhase = "";
      this.state.cleanMsg = triage.complete
        ? `${triage.applied === 1 ? "Se descartó 1 foto sin cara clara" : `Se descartaron ${triage.applied} fotos sin cara clara`}. Quedan ${triage.kept + triage.kept_recurring} por revisar`
        : "La lista cambió mientras se revisaba. Toca Limpiar otra vez";
      await this.review.refresh();
    } catch (err: any) {
      if (run !== this.run) return;
      this.state.cleanPhase = "";
      this.state.cleanMsg = err?.message || "No se pudieron descartar";
    }
  }

  cancel() {
    this.run++;
    this.state.cleanPhase = "";
    this.state.cleanMsg = "";
  }
}
