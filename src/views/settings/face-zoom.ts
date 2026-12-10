import type { FaceCapture, MemberCluster, Person } from "../../utils/server-handler";
import { positionRing } from "./face-ring";
import type { HouseholdServiceClass } from "./household.service";
import { captureKindLabel, captureWhen, setViewerNavHidden, timesSeen } from "./settings.words";

/**
 * Full-image lightbox over a photo collection (paged).
 * The viewer opens on ONE photo but carries the whole collection so you can page
 * through (← → keys, swipe, or the on-screen arrows) without closing — each frame
 * shows the full capture (contain), ringing THE face when its position is known.
 * Two collections feed it: the audit clusters (CTA = "Not me" detach) and the
 * capture-ledger photos (CTA = "Delete photo") — one generic item shape.
 */
export class FaceZoom {
  private items: {
    url: string;
    sub: string;
    faceBox: number[] | null;
    guestId: string; // set → "Not me" CTA
    captureId: number; // set → "Delete photo" CTA
  }[] = [];
  private noun = "Foto";
  private gesturesOff: (() => void) | null = null;

  constructor(private household: HouseholdServiceClass) {}

  private get state() {
    return this.household.state;
  }

  /** Open the full-image lightbox on an audit cluster's face — the whole capture
   * (contain, so a tall standing-person crop is never cut off) with a ring on the
   * exact face this cluster is about (the pain point that made manual review guesswork
   * when a photo held several faces). Pages through the member's whole collection. */
  openCluster(cluster: MemberCluster) {
    if (!cluster?.thumbUrl) return;
    const list = this.state.memberClusters.filter((cluster) => cluster.thumbUrl);
    this.items = list.map((cluster) => ({
      url: cluster.thumbUrl || "",
      sub: cluster.no_face
        ? "En esta foto no se ve bien la cara"
        : cluster.score !== null
          ? `Parecido ${Math.round(cluster.score * 100)}% · ${timesSeen(cluster.sightings)}`
          : timesSeen(cluster.sightings),
      faceBox: cluster.face_box && cluster.face_box.length === 4 ? cluster.face_box : null,
      guestId: cluster.guest_id,
      captureId: 0,
    }));
    this.noun = "Cara reconocida";
    this.openAt(list.findIndex((other) => other.guest_id === cluster.guest_id));
  }

  /** Open the lightbox on an archived ledger photo (the "re-do the soup" grid) —
   * big enough to actually judge, with Delete right there. */
  openCapture(cap: FaceCapture) {
    if (!cap?.imageUrl) return;
    const list = this.state.memberCaptures.filter((capture) => capture.imageUrl);
    this.items = list.map((item) => ({
      url: item.imageUrl || "",
      sub: `${captureKindLabel(item.kind)}${item.score !== null ? ` · parecido ${Math.round(item.score * 100)}%` : ""} · ${captureWhen(item.ts)}`,
      faceBox: null,
      guestId: "",
      captureId: item.id,
    }));
    this.noun = "Foto guardada";
    this.openAt(list.findIndex((item) => item.id === cap.id));
  }

  /** Open the lightbox on one roster face: a single image, no paging and no CTA. */
  openPerson(person: Person) {
    if (!person?.thumbUrl) return; // nothing captured yet → no-op
    this.close(); // drop any prior collection listeners
    this.state.zoomUrl = person.thumbUrl;
    this.state.zoomLabel = person.name || person.label;
    this.state.zoomSub =
      person.class === "guest"
        ? `Invitado · ${timesSeen(person.sightings ?? 0)}`
        : "Integrante de la familia";
    this.state.zoomFaceBox = null; // roster faces carry no per-face box → no ring
    this.state.zoomCount = 1; // single image → no nav arrows
    this.state.zoomHasPrev = false;
    this.state.zoomHasNext = false;
    this.state.zoomGuestId = ""; // roster face → no detach CTA
    this.state.zoomOpen = true;
    setViewerNavHidden(true); // hide nav under the viewer
  }

  /** Drops what lives outside the bind (the document's listeners, the collection) when the view goes away. */
  release() {
    this.gesturesOff?.();
    this.gesturesOff = null;
    this.items = [];
  }

  private openAt(index: number) {
    if (!this.items.length) return;
    this.state.zoomOpen = true;
    setViewerNavHidden(true); // the phone nav bar can't be out-stacked from here — hide it
    this.renderAt(Math.max(0, index));
    this.bindGestures();
  }

  private renderAt(index: number) {
    const list = this.items;
    if (!list.length) return;
    const clamped = Math.max(0, Math.min(index, list.length - 1));
    const item = list[clamped];
    this.state.zoomIndex = clamped;
    this.state.zoomCount = list.length;
    this.state.zoomHasPrev = clamped > 0;
    this.state.zoomHasNext = clamped < list.length - 1;
    this.state.zoomGuestId = item.guestId;
    this.state.zoomCaptureId = item.captureId;
    this.state.zoomUrl = item.url;
    this.state.zoomLabel = `${this.noun} ${clamped + 1} / ${list.length}`;
    this.state.zoomSub = item.sub;
    this.state.zoomFaceBox = item.faceBox;
    // Re-run ring placement once the (new) image has loaded.
    requestAnimationFrame(() => this.placeRing());
  }

  private placeRing() {
    positionRing(".face-zoom-img", ".face-zoom-ring", this.state.zoomFaceBox, () => this.placeRing());
  }

  next() {
    if (this.state.zoomHasNext) this.renderAt(this.state.zoomIndex + 1);
  }

  prev() {
    if (this.state.zoomHasPrev) this.renderAt(this.state.zoomIndex - 1);
  }

  /** Tear down the lightbox + its gesture listeners (called by closeFace). */
  close() {
    this.state.zoomOpen = false;
    this.state.zoomGuestId = "";
    this.state.zoomCaptureId = 0;
    this.gesturesOff?.();
    this.gesturesOff = null;
    this.items = [];
    setViewerNavHidden(false);
  }

  /** The same "Not me" CTA the thumbnail carries, from inside the full-image viewer:
   * detach this face from the member, drop it from the open collection, and advance to
   * the next (or close when it was the last one). */
  async detach() {
    const id = this.state.zoomGuestId;
    if (!id) return;
    await this.household.people.detachCluster(id); // un-merge + back to review + refresh roster
    this.dropItem((item) => item.guestId !== id);
  }

  /** "Delete photo" from inside the viewer — remove the archived ledger photo
   * (permanently) and advance, mirroring detach for the captures collection. */
  async deleteCapture() {
    const id = this.state.zoomCaptureId;
    if (!id) return;
    await this.household.people.deleteCapture(id);
    this.dropItem((item) => item.captureId !== id);
  }

  private dropItem(keep: (item: { guestId: string; captureId: number }) => boolean) {
    this.items = this.items.filter(keep);
    if (!this.items.length) {
      this.close();
      return;
    }
    this.renderAt(Math.min(this.state.zoomIndex, this.items.length - 1));
  }

  /** ← / → (and swipe) page through the collection; Esc closes. Listeners live on
   * document so they survive bindrjs re-renders; torn down on close. Mirrors the
   * review card's gesture handling but navigates instead of answering. */
  private bindGestures() {
    this.gesturesOff?.(); // never stack listeners across reopens
    let startX = 0;
    let dragging = false;
    const onStart = (event: TouchEvent) => {
      if (!(event.target as HTMLElement | null)?.closest?.(".face-zoom-card")) return;
      dragging = true;
      startX = event.touches[0].clientX;
    };
    const onEnd = (event: TouchEvent) => {
      if (!dragging) return;
      dragging = false;
      const dx = (event.changedTouches[0]?.clientX ?? startX) - startX;
      if (Math.abs(dx) > 50) (dx < 0 ? this.next() : this.prev());
    };
    const onKey = (event: KeyboardEvent) => {
      if (!this.state.zoomOpen) return;
      if (event.key === "Escape") this.close();
      else if (event.key === "ArrowRight") this.next();
      else if (event.key === "ArrowLeft") this.prev();
    };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("keydown", onKey);
    this.gesturesOff = () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("keydown", onKey);
    };
  }
}
