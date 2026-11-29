import { showToaster } from "../../components/popup-message/popup-message";
import { plainData } from "../../core/plain-data";
import {
  SessionUser,
  changePassword,
  createUser,
  currentUser,
  deleteUser,
  listUsers,
  logout,
} from "../../utils/auth";
import {
  enrollVoiceprint,
  forgetVoiceprint,
  getVoiceprintSamples,
  speakerAvailable,
  enrollFace,
  forgetFace,
  getFaceSamples,
  visionAvailable,
  listPeople,
  nameGuest,
  promoteGuest,
  listFaceReview,
  triageFaceReview,
  rejectFaceSuggestion,
  forgetGuest,
  mergeGuest,
  listMemberClusters,
  detachCluster,
  listFaceCaptures,
  deleteFaceCapture,
  undoPromote,
  rebuildFaceProfile,
  getFaceThresholds,
  setFaceThresholds,
  type ReviewCard,
  type MemberCluster,
  type FaceCapture,
  calendarStatus,
  calendarEnrollStart,
  calendarRevoke,
  calendarCalendars,
  calendarAddCalendar,
  calendarRecheck,
  calendarRemove,
  calendarSetFamily,
  calendarAssign,
  type CalendarsView,
} from "../../utils/server-handler";
import { blobToWav16k } from "../../utils/audio-wav";
import {
  VoiceSession,
  FaceSession,
  VOICE_SCRIPT,
  FACE_POSES,
  speakAura,
} from "../../utils/media-enroll";
import type { SettingsState } from "../settings/settings.model";

// The phone nav bar (#nav-bar) is a fixed sibling of #main-content; because
// #main-content is itself position:fixed (its own stacking context at z:auto), a modal
// nested inside it can't out-stack the nav no matter its z-index. The full-image viewer
// wants the whole screen, so we hide the nav for its lifetime via a body class (no
// reflow — the nav is fixed). See nav.scss `body.face-viewer-open`.
function setViewerNavHidden(on: boolean) {
  document.body.classList.toggle("face-viewer-open", on);
}

// Min mic peak (0..1) for a voice line to count — below this we ask the user to retry
// the same line instead of enrolling near-silence.
const MIN_VOICE_PEAK = 0.05;
// How long a face pose must stay framed before the auto-capture countdown fires (ms).
const FACE_STEADY_MS = 500;

// Display words for a capture's `kind` (the key itself stays as the service sends it).
const CAPTURE_KIND_LABELS: Record<string, string> = {
  enroll: "registro",
  match: "reconocida",
  promoted: "confirmada",
  healed: "automática",
  cluster: "agrupada",
  ambiguous: "dudosa",
};
function captureKindLabel(kind: string): string {
  return CAPTURE_KIND_LABELS[kind] || kind;
}

/** "1 vez en cámara" / "3 veces en cámara". */
export function timesSeen(n: number): string {
  return `${n === 1 ? "1 vez" : `${n} veces`} en cámara`;
}

/** "3 fotos" / "1 foto". */
function photos(n: number): string {
  return n === 1 ? "1 foto" : `${n} fotos`;
}

/** "3 muestras" / "1 muestra". */
function samplesText(n: number): string {
  return n === 1 ? "1 muestra" : `${n} muestras`;
}

// The vision-service names an unlabelled cluster "Person N"; show it in Spanish
// (the stored label is untouched).
function personLabel(label: string): string {
  return label.replace(/^Person (\d+)$/, "Persona $1");
}

/** A capture's timestamp for the lightbox, in the house's locale. */
function captureWhen(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts.slice(0, 16);
  return d.toLocaleString("es-MX", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * Household roster management for the assistant settings view: list members,
 * add a new one, tweak a member's display name (the prefs the agent
 * reads), remove a member, and sign out. State lives on the assistant bind so
 * bindrjs re-renders; arrays are reassigned (not mutated) so the proxy notices.
 */
export class HouseholdServiceClass {
  private state!: SettingsState;
  /** Bumped on attach/detach — long async flows (the calendar-link poll) compare
   *  their captured epoch and stop instead of running against a dead view. */
  private epoch = 0;

  attach(state: SettingsState) {
    this.epoch++;
    this.state = state;
    this.state.meId = currentUser()?.id || "";
    this.refresh();
    this.refreshVoiceSamples();
    this.refreshFaceSamples();
    this.refreshCalendar();
  }

  /** Release everything that lives OUTSIDE the bind when the Settings view
   * unmounts (tab switch) with a flow still open — the DOM is swapped without
   * closeReview/closeZoom/cancel* ever running. Left behind, the document-level
   * gesture listeners survive per occurrence, each retaining the whole dead bind
   * graph — and the leaked keydown still saw reviewOpen=true, so arrow keys on
   * OTHER tabs kept firing real promote/reject answers. The nav-hiding body
   * class and any live mic/camera enrollment session are the same class of
   * escapee. No network refreshes here — the next attach() refetches anyway. */
  detach() {
    this.epoch++;
    this.reviewGesturesOff?.();
    this.reviewGesturesOff = null;
    this.lastAssign = null;
    this.zoomGesturesOff?.();
    this.zoomGesturesOff = null;
    this.zoomItems = [];
    this.reviewQueue = [];
    setViewerNavHidden(false);
    this.cancelVoiceEnroll();
    this.cancelFaceEnroll();
  }

  // ── Google Calendar (per-member + family link) ────────────────────────────
  // calendar-service owns the credentials; this reflects connected state + drives linking. Two
  // real auth modes (CALENDAR_PLAN §2/§6): "service_account" (members share a calendar with the SA
  // email, then link it by id) and "oauth" (per-account consent). The control only appears once a
  // real backend is live; the null simulation backend has nothing to connect.
  async refreshCalendar() {
    // `calendarChecking` covers the WHOLE first pass — status AND the Google
    // discovery round-trip (the slow part) — so the section shows a loading row
    // instead of flashing "not connected" + the add-your-emails hint.
    this.state.calendarChecking = true;
    try {
      const st = await calendarStatus();
      this.state.calendarEnabled = st.ok && !!st.auth;
      this.state.calendarAuth = st.auth;
      this.state.calendarSaEmail = st.saEmail;
      this.state.calendarHouseLinked = st.houseLinked;
      if (st.auth === "service_account") {
        await this.refreshCalendarDiscovery();
      } else {
        this.state.calendarMineLinked = !!this.state.meId && st.enrolled.includes(this.state.meId);
      }
    } finally {
      this.state.calendarChecking = false;
    }
  }

  // ── Service-account mode: auto-discovery (share in Google, pick here — no calendar ids) ──
  /** Pull every calendar shared with the SA + the current family/member assignment, and project it
   *  onto the picker state (which is mine, which is read-only). */
  private async refreshCalendarDiscovery() {
    this.projectCalendars(await calendarCalendars());
  }

  /** Project a /calendars view onto the picker state (which is mine, read-only, pending). */
  private projectCalendars(v: CalendarsView) {
    this.state.calendarSaEmail = v.saEmail || this.state.calendarSaEmail;
    this.state.calendarFamilyId = v.family;
    const mine = v.members[this.state.meId]?.calendars || [];
    this.state.calDiscovered = v.calendars.map((c) => ({
      id: c.id,
      summary: c.summary || c.id,
      writable: c.writable,
      reachable: c.reachable,
      mine: mine.includes(c.id),
    }));
    this.state.calendarMineLinked = mine.length > 0;
    this.state.calendarMsg = v.error ? `No se pudo conectar con Google: ${v.error}` : "";
  }

  /** Re-probe added calendars — pending ones flip to connected once you've shared them with the SA. */
  async recheckCalendars() {
    if (this.state.calendarBusy) return;
    this.state.calendarBusy = true;
    this.state.calendarMsg = "";
    try {
      this.projectCalendars(await calendarRecheck());
    } catch (err: any) {
      this.state.calendarMsg = err?.message || "No se pudo volver a revisar";
    } finally {
      this.state.calendarBusy = false;
    }
  }

  /** Forget a calendar (wrong address / no longer wanted). */
  async removeCalendar(id: string) {
    if (!id || this.state.calendarBusy) return;
    this.state.calendarBusy = true;
    this.state.calendarMsg = "";
    try {
      await calendarRemove(id);
      await this.refreshCalendar();
    } catch (err: any) {
      this.state.calendarMsg = err?.message || "No se pudo quitar ese calendario";
    } finally {
      this.state.calendarBusy = false;
    }
  }

  /** Add a calendar the SA can't auto-see (shared with it but not in its list) by its address —
   *  for a primary calendar, the account's email. Verifies + registers it, then it appears below. */
  async addCalendarById() {
    const id = (this.state.calAddId || "").trim();
    if (!id || this.state.calendarBusy) {
      if (!id) this.state.calendarMsg = "Escribe el correo o el identificador del calendario.";
      return;
    }
    this.state.calendarBusy = true;
    this.state.calendarMsg = "";
    try {
      await calendarAddCalendar(id);
      this.state.calAddId = "";
      await this.refreshCalendar();
      showToaster({ from: "bottom", message: "Calendario agregado", timer: 1600 });
    } catch (err: any) {
      this.state.calendarMsg = err?.message || "No se pudo agregar ese calendario";
    } finally {
      this.state.calendarBusy = false;
    }
  }

  /** Pick which shared calendar is the household's family calendar. */
  async setFamilyCal(id: string) {
    if (!id || id === this.state.calendarFamilyId) return;
    this.state.calendarBusy = true;
    this.state.calendarMsg = "";
    try {
      await calendarSetFamily(id);
      await this.refreshCalendar();
      showToaster({ from: "bottom", message: "Calendario de la familia guardado", timer: 1600 });
    } catch (err: any) {
      this.state.calendarMsg = err?.message || "No se pudo guardar el calendario de la familia";
    } finally {
      this.state.calendarBusy = false;
    }
  }

  /** Add/remove a shared calendar from the signed-in member's set (writes go to the writable one). */
  async toggleMine(id: string) {
    if (!this.state.meId || this.state.calendarBusy) return;
    const cur = this.state.calDiscovered.find((c) => c.id === id);
    const want = !cur?.mine;
    const ids = this.state.calDiscovered.filter((c) => (c.id === id ? want : c.mine)).map((c) => c.id);
    this.state.calendarBusy = true;
    this.state.calendarMsg = "";
    try {
      await calendarAssign(this.state.meId, ids);
      await this.refreshCalendar();
    } catch (err: any) {
      this.state.calendarMsg = err?.message || "No se pudieron guardar tus calendarios";
    } finally {
      this.state.calendarBusy = false;
    }
  }

  /** Link the signed-in member's personal Google calendar. */
  async connectMyCalendar() {
    await this.connectCalendar(this.state.meId, () => this.state.calendarMineLinked);
  }

  /** Link the shared family (house) Google calendar — the always-available default target. */
  async connectHouseCalendar() {
    await this.connectCalendar("house", () => this.state.calendarHouseLinked);
  }

  /** Start a Google OAuth link for `userId`, open the consent tab, then poll until it lands. */
  private async connectCalendar(userId: string, linked: () => boolean) {
    if (!userId || this.state.calendarBusy) return;
    this.state.calendarMsg = "";
    let authUrl: string;
    try {
      authUrl = await calendarEnrollStart(userId);
    } catch (err: any) {
      this.state.calendarMsg = err?.message || "No se pudo empezar a conectar";
      return;
    }
    if (authUrl.startsWith("null://")) {
      // Simulated link (null backend already enrolled the user on /enroll/start).
      await this.refreshCalendar();
      showToaster({ from: "bottom", message: "Calendario conectado (simulado)", timer: 1800 });
      return;
    }
    // Real Google: consent happens in a new tab; calendar-service stores the token on the
    // redirect. We can't see that tab, so poll /status until the link shows up.
    window.open(authUrl, "_blank", "noopener");
    const ep = this.epoch; // stop polling if Settings unmounts mid-link (audit D10)
    this.state.calendarBusy = true;
    this.state.calendarMsg = "Termina de iniciar sesión con Google en la pestaña nueva…";
    let ok = false;
    for (let i = 0; i < 16 && !ok && this.epoch === ep; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      if (this.epoch !== ep) return;
      await this.refreshCalendar();
      ok = linked();
    }
    if (this.epoch !== ep) return;
    this.state.calendarBusy = false;
    this.state.calendarMsg = ok ? "" : "Todavía no se conecta. Termina de iniciar sesión con Google y vuelve a abrir Ajustes.";
    if (ok) showToaster({ from: "bottom", message: "Calendario conectado", timer: 1800 });
  }

  async disconnectMyCalendar() {
    await this.revokeCalendar(this.state.meId);
  }

  async disconnectHouseCalendar() {
    await this.revokeCalendar("house");
  }

  private async revokeCalendar(userId: string) {
    if (!userId) return;
    try {
      await calendarRevoke(userId);
      await this.refreshCalendar();
      showToaster({ from: "bottom", message: "Calendario desconectado", timer: 1600 });
    } catch (err: any) {
      this.state.calendarMsg = err?.message || "No se pudo desconectar el calendario";
    }
  }

  private async refreshVoiceSamples() {
    // The Voice ID control only appears when the speaker-id service is up (the
    // feature's on/off switch); skip the sample lookup entirely when it's off.
    this.state.voiceIdEnabled = await speakerAvailable();
    const id = currentUser()?.id;
    // -1 = "still checking" (the head shows dots, not a false "not enrolled").
    this.state.voiceSamples =
      this.state.voiceIdEnabled && id ? await getVoiceprintSamples(id) : 0;
  }

  private async refreshFaceSamples() {
    // The Face ID control + the People roster only appear when the vision-service is
    // up + routed — same on/off pattern as Voice ID.
    this.state.faceIdEnabled = await visionAvailable();
    this.state.peopleEnabled = this.state.faceIdEnabled;
    const id = currentUser()?.id;
    // -1 = "still checking" (the head shows dots, not a false "not enrolled").
    this.state.faceSamples =
      this.state.faceIdEnabled && id ? await getFaceSamples(id) : 0;
    if (this.state.peopleEnabled) {
      this.refreshPeople();
      this.refreshReview();
      this.loadThresholds();
    }
  }

  // ── People roster (labeling lives in the review flow; the list just shows it) ──
  async refreshPeople() {
    const all = await listPeople();
    // Named guests are review targets ("It's Abuela") — surfaced in the card's
    // someone-else picker alongside household members.
    this.state.namedGuests = all.filter((p) => p.class === "guest" && p.named);
    // The roster shows identities a human has vouched for: household + named
    // guests. Unnamed clusters ARE the review queue — rendering all ~150 of them
    // here too (rows + thumb fetches, rebuilt on every refresh) was the main
    // settings lag at big queue sizes, and rows nobody can act on beyond
    // "Forget" carried no information the banner count doesn't.
    this.state.people = all.filter((p) => p.class === "household" || p.named);
  }

  /** Forget a labelled guest — the mistake-eraser now that per-row labeling is
   * gone: delete the cluster and the person re-enters review on their next
   * sighting. Admin-gated server-side. */
  async forgetPerson(id: string) {
    try {
      await forgetGuest(id);
      this.state.peopleMsg = "Olvidada. Se volverá a revisar si las cámaras la ven";
      await this.refreshPeople();
      await this.refreshReview();
    } catch (err: any) {
      this.state.peopleMsg = err?.message || "No se pudo olvidar a esa persona";
    }
  }

  // ── Recognized-face audit (per member) + "that wasn't me" correction ────────
  // Every image the auto-heal/promote folded into a member is reviewable: open the
  // member's panel to see the faces behind their profile (worst-match first), and
  // detach any the thresholds got wrong — it un-merges + returns to the review queue.
  async toggleClusters(userId: string) {
    if (this.state.clustersOpenFor === userId) {
      this.state.clustersOpenFor = "";
      this.state.memberClusters = [];
      return;
    }
    this.state.clustersOpenFor = userId;
    this.state.clustersBusy = true;
    this.state.memberClusters = [];
    this.state.memberClusters = await listMemberClusters(userId);
    this.state.clustersBusy = false;
  }

  async detachClusterAction(guestId: string) {
    try {
      await detachCluster(guestId);
      // plainData: filtering a bound array yields the surviving item PROXIES —
      // reassigning them verbatim makes bindrjs wrap each survivor in another
      // proxy layer per action (audit D9).
      this.state.memberClusters = this.state.memberClusters
        .filter((c) => c.guest_id !== guestId)
        .map(plainData);
      this.state.peopleMsg = "Quitada. Esa cara regresa a la lista por revisar";
      await this.refreshReview();
    } catch (err: any) {
      this.state.peopleMsg = err?.message || "No se pudo quitar esa cara";
    }
  }

  // ── Photo archive ("re-do the soup") — the capture ledger + delete + rebuild ──
  // A member's face profile is just the running mean of these archived ingredients
  // (the vision-service keeps every crop + its exact embedding permanently). Deleting
  // a photo removes it for good; Rebuild then REPLACES the profile with the mean of
  // exactly what remains — the recovery path when recognition got polluted, without
  // re-enrolling from scratch.
  async togglePhotos(userId: string) {
    if (this.state.photosOpenFor === userId) {
      this.state.photosOpenFor = "";
      this.state.memberCaptures = [];
      return;
    }
    this.state.photosOpenFor = userId;
    this.state.rebuildArmed = false;
    this.state.photosBusy = true;
    this.state.memberCaptures = [];
    const { total, captures } = await listFaceCaptures(userId);
    // `kind` stays the service's key; `kindLabel` is the word shown on the tile.
    this.state.memberCaptures = captures.map((c) => ({ ...c, kindLabel: captureKindLabel(c.kind) }));
    this.state.capturesTotal = total;
    this.state.photosBusy = false;
  }

  async deleteCaptureAction(id: number) {
    try {
      await deleteFaceCapture(id);
      // plainData: same survivor-reproxy hazard as detachClusterAction (audit D9).
      this.state.memberCaptures = this.state.memberCaptures
        .filter((c) => c.id !== id)
        .map(plainData);
      this.state.capturesTotal = Math.max(0, this.state.capturesTotal - 1);
      this.state.rebuildArmed = false; // the set changed — re-confirm deliberately
    } catch (err: any) {
      this.state.peopleMsg = err?.message || "No se pudo eliminar esa foto";
    }
  }

  /** Two-tap confirm: the first tap arms the button, the second replaces the
   * member's profile with the mean of every photo still archived for them. */
  async rebuildProfile(userId: string) {
    if (this.state.rebuildBusy) return;
    if (!this.state.rebuildArmed) {
      this.state.rebuildArmed = true;
      return;
    }
    this.state.rebuildBusy = true;
    try {
      const member = this.state.households.find((u) => u.id === userId);
      const samples = await rebuildFaceProfile(userId, member?.displayName);
      this.state.rebuildArmed = false;
      showToaster({
        from: "bottom",
        message: `Perfil armado de nuevo con ${photos(samples)}`,
        timer: 2200,
      });
      await this.refreshPeople();
      if (userId === this.state.meId) this.state.faceSamples = samples;
    } catch (err: any) {
      this.state.peopleMsg = err?.message || "No se pudo volver a armar el perfil";
    } finally {
      this.state.rebuildBusy = false;
    }
  }

  // ── Recognition thresholds (view + live-tune the auto-heal ladder) ──────────
  async loadThresholds() {
    this.state.thresholds = await getFaceThresholds();
  }

  async saveThreshold(key: string, raw: string) {
    const value = parseFloat(raw);
    if (Number.isNaN(value)) return;
    try {
      this.state.thresholds = await setFaceThresholds({ [key]: value });
      this.state.peopleMsg = "Umbral guardado";
    } catch (err: any) {
      this.state.peopleMsg = err?.message || "No se pudo guardar el umbral";
    }
  }

  async resetThreshold(key: string) {
    try {
      this.state.thresholds = await setFaceThresholds({ [key]: null });
    } catch (err: any) {
      this.state.peopleMsg = err?.message || "No se pudo restablecer el umbral";
    }
  }

  // ── Face review — the "Is this you?" card stack ─────────────────────────────
  // The queue is confidence-tiered server-side (vision /people/review) across
  // EVERY known identity; the definitely-them tier auto-merges before we ever see
  // it. ANY household member can answer EVERY card — guests never log in, so
  // persisting them (and clearing the whole queue) is the household's job. The
  // ordering keeps self-identification first: cards suggested as YOU ("Is this
  // you?"), then named guests / unclaimed faces, then cards that look like OTHER
  // members ("Is this Ana?" — answer for them). Answers feed the gallery back
  // (promote / merge / reject), so every swipe makes tomorrow's recognition sharper.
  private reviewCursor = 0;
  private reviewGesturesOff: (() => void) | null = null;
  // The queue lives here as a PLAIN array, never on the bind: the template only
  // needs the count, and proxying ~150 card objects registered thousands of
  // reactive paths that made every later state write pay a full-graph scan.
  private reviewQueue: ReviewCard[] = [];

  async refreshReview() {
    const { cards, healed } = await listFaceReview();
    const rank = (c: ReviewCard) =>
      c.suggested?.kind === "member"
        ? c.suggested.id === this.state.meId ? 0 : 3
        : c.suggested ? 1 : 2;
    this.reviewQueue = [...cards].sort((a, b) => rank(a) - rank(b));
    this.state.reviewCount = this.reviewQueue.length;
    this.state.reviewOthers = cards.filter((c) => rank(c) === 3).length;
    this.state.reviewHealed = healed;
    if (healed > 0) this.refreshPeople(); // auto-merges changed the roster
  }

  // ── "Clean up" — discard the cards nobody could identify ────────────────────
  // A queue ignored for months is mostly crops with no clear face (measured
  // 2026-10-17: ~2/3 of 797). The service re-judges every thumbnail against the
  // same gate it holds live faces to, a time-budgeted slice per call; we loop
  // until it reports complete, show the count, and apply ONLY on an explicit
  // second tap. Recurring people are never listed (service-side rule).
  private cleanupRun = 0; // bumps on cancel/close so a stale loop stops itself

  async reviewCleanup() {
    if (this.state.cleanPhase === "scanning" || this.state.cleanPhase === "applying") return;
    const run = ++this.cleanupRun;
    this.state.cleanPhase = "scanning";
    this.state.cleanMsg = "";
    this.state.cleanScanned = 0;
    this.state.cleanTotal = this.state.reviewCount;
    this.state.cleanDiscard = 0;
    try {
      for (;;) {
        const r = await triageFaceReview(false);
        if (run !== this.cleanupRun) return; // cancelled meanwhile
        this.state.cleanTotal = r.total;
        this.state.cleanScanned = r.scanned;
        this.state.cleanDiscard = r.discard.length;
        this.state.cleanKept = r.kept + r.kept_recurring;
        if (r.complete) break;
        if (r.pending === 0) {
          // Nothing left to judge but some cards couldn't be (face engine down).
          this.state.cleanPhase = "";
          this.state.cleanMsg = `${r.unjudged === 1 ? "1 foto no se pudo revisar" : `${r.unjudged} fotos no se pudieron revisar`} por ahora. Intenta más tarde`;
          return;
        }
      }
      this.state.cleanPhase = this.state.cleanDiscard > 0 ? "ready" : "";
      if (this.state.cleanDiscard === 0)
        this.state.cleanMsg = "Todas las fotos por revisar tienen una cara clara. No hay nada que limpiar";
    } catch (err: any) {
      if (run !== this.cleanupRun) return;
      this.state.cleanPhase = "";
      this.state.cleanMsg = err?.message || "No se pudieron revisar las fotos";
    }
  }

  async reviewCleanupApply() {
    if (this.state.cleanPhase !== "ready") return;
    const run = ++this.cleanupRun;
    this.state.cleanPhase = "applying";
    try {
      const r = await triageFaceReview(true);
      if (run !== this.cleanupRun) return;
      this.state.cleanPhase = "";
      this.state.cleanMsg = r.complete
        ? `${r.applied === 1 ? "Se descartó 1 foto sin cara clara" : `Se descartaron ${r.applied} fotos sin cara clara`}. Quedan ${r.kept + r.kept_recurring} por revisar`
        : "La lista cambió mientras se revisaba. Toca Limpiar otra vez";
      await this.refreshReview();
    } catch (err: any) {
      if (run !== this.cleanupRun) return;
      this.state.cleanPhase = "";
      this.state.cleanMsg = err?.message || "No se pudieron descartar";
    }
  }

  reviewCleanupCancel() {
    this.cleanupRun++;
    this.state.cleanPhase = "";
    this.state.cleanMsg = "";
  }

  openReview() {
    if (!this.reviewQueue.length) return;
    this.state.reviewTotal = this.reviewQueue.length;
    this.state.reviewMsg = "";
    this.state.reviewBusy = false;
    this.lastAssign = null;
    this.state.reviewLast = "";
    this.state.reviewLastUndoable = false;
    this.state.reviewOpen = true;
    setViewerNavHidden(true); // the phone nav bar can't be out-stacked from here — hide it
    this.presentReviewCard(0);
    this.bindReviewGestures();
  }

  async closeReview() {
    this.reviewGesturesOff?.();
    this.reviewGesturesOff = null;
    this.state.reviewOpen = false;
    setViewerNavHidden(false);
    await this.refreshPeople(); // answers changed the roster + the queue
    await this.refreshReview();
  }

  /** Flatten cards[i] into the primitive fields the overlay renders (reassigning
   * primitives re-renders the gated region and is null-safe — lightbox posture). */
  private presentReviewCard(i: number) {
    this.reviewCursor = i;
    const card: ReviewCard | undefined = this.reviewQueue[i];
    this.state.reviewHasCard = !!card;
    this.state.reviewIndex = Math.min(i + 1, this.state.reviewTotal);
    this.state.reviewThumbUrl = card?.thumbUrl || "";
    this.state.reviewLabel = personLabel(card?.label || "");
    this.state.reviewSightings = card?.sightings || 0;
    this.state.reviewTier = card?.tier || "";
    this.state.reviewSuggestKind = card?.suggested?.kind || "";
    this.state.reviewSuggestName = card?.suggested?.name || "";
    // Self-identification ("Is this you?") vs answering for someone else ("Is this
    // Ana / Abuela?") — same yes/no mechanics, different phrasing.
    this.state.reviewSuggestIsMe =
      card?.suggested?.kind === "member" && card.suggested.id === this.state.meId;
    this.state.reviewScore = card?.suggested
      ? Math.round(card.suggested.score * 100)
      : 0;
    // FIXED answer slots: the ROSTER decides which buttons exist and where (me,
    // then the other members in roster order) so a run of cards never swaps CTAs
    // under muscle memory. The per-card ranking only moves the `likely` highlight;
    // a slot disappears only when that identity was answered "not them" for this
    // cluster. A named-guest candidate takes the stable LAST slot.
    const rejected = card?.rejected_user_ids || [];
    this.state.reviewMeShown = !!card && !rejected.includes(this.state.meId);
    const others = this.state.households.filter(
      (u) => u.id !== this.state.meId && !rejected.includes(u.id)
    );
    const label = (u?: SessionUser) =>
      u ? `Es ${u.displayName || u.username}` : "";
    this.state.reviewM2Id = others[0]?.id || "";
    this.state.reviewM2Label = label(others[0]);
    this.state.reviewM3Id = others[1]?.id || "";
    this.state.reviewM3Label = label(others[1]);
    const guest = (card?.candidates || []).find(
      (c) => c.kind === "guest" && c.name
    );
    this.state.reviewGuestId = guest?.id || "";
    this.state.reviewGuestLabel = guest ? `Es ${guest.name}` : "";
    // The highlight: the suggestion when there is one, else the top-ranked
    // candidate — rendered as emphasis + score ON its slot, never as reordering.
    const likely = card?.suggested || (card?.candidates || [])[0] || null;
    this.state.reviewLikelyId = likely?.id || "";
    this.state.reviewLikelyScore = likely ? Math.round(likely.score * 100) : 0;
    this.reviewFaceBox =
      card?.face_box && card.face_box.length === 4 ? card.face_box : null;
    this.state.reviewHasFaceBox = !!this.reviewFaceBox;
    this.state.reviewNoFace = !!card?.no_face;
    // The ring needs the RENDERED image's geometry — position it after this
    // state write has re-rendered the card (and again once the image loads).
    requestAnimationFrame(() => this.positionFaceRing());
  }

  /** Ring THE face the card is about. The photo renders object-fit:contain (so a
   * face can never be crop-cut out of view); this maps the normalized face box
   * through the contain transform onto the displayed image. Direct style writes —
   * same no-re-render posture as the drag. */
  private reviewFaceBox: number[] | null = null;

  private positionFaceRing() {
    this.positionRing("img.review-card-img", ".review-face-ring", this.reviewFaceBox,
                      () => this.positionFaceRing());
  }

  /** Place a highlight ring over THE face (`box` = normalized [x,y,w,h] within the
   * image) accounting for the image's `object-fit: contain` letterboxing, so it works
   * for both the review card and the full-image lightbox. Retries once the image
   * loads. Shared so multi-face disambiguation is identical everywhere. */
  private positionRing(imgSel: string, ringSel: string, box: number[] | null,
                       retry: () => void) {
    const ring = document.querySelector<HTMLElement>(ringSel);
    if (!ring) return;
    const img = document.querySelector<HTMLImageElement>(imgSel);
    if (!box || box.length !== 4 || !img) {
      ring.style.display = "none";
      return;
    }
    if (!img.complete || !img.naturalWidth) {
      ring.style.display = "none";
      img.addEventListener("load", retry, { once: true });
      return;
    }
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const cw = img.clientWidth, ch = img.clientHeight;
    const s = Math.min(cw / iw, ch / ih);
    const dw = iw * s, dh = ih * s;
    const ox = img.offsetLeft + (cw - dw) / 2;
    const oy = img.offsetTop + (ch - dh) / 2;
    const [fx, fy, fw, fh] = box;
    const px = fw * dw * 0.18, py = fh * dh * 0.18; // breathing room around the face
    ring.style.left = `${ox + fx * dw - px}px`;
    ring.style.top = `${oy + fy * dh - py}px`;
    ring.style.width = `${fw * dw + 2 * px}px`;
    ring.style.height = `${fh * dh + 2 * py}px`;
    ring.style.display = "block";
  }

  // ── Full-image lightbox over a photo collection (paged) ─────────────────────
  // The viewer opens on ONE photo but carries the whole collection so you can page
  // through (← → keys, swipe, or the on-screen arrows) without closing — each frame
  // shows the full capture (contain), ringing THE face when its position is known.
  // Two collections feed it: the audit clusters (CTA = "Not me" detach) and the
  // capture-ledger photos (CTA = "Delete photo") — one generic item shape.
  private zoomItems: {
    url: string;
    sub: string;
    faceBox: number[] | null;
    guestId: string; // set → "Not me" CTA
    captureId: number; // set → "Delete photo" CTA
  }[] = [];
  private zoomNoun = "Foto";
  private zoomGesturesOff: (() => void) | null = null;

  /** Open the full-image lightbox on an audit cluster's face — the whole capture
   * (contain, so a tall standing-person crop is never cut off) with a ring on the
   * exact face this cluster is about (the pain point that made manual review guesswork
   * when a photo held several faces). Pages through the member's whole collection. */
  openClusterFace(cluster: MemberCluster) {
    if (!cluster?.thumbUrl) return;
    const list = this.state.memberClusters.filter((c) => c.thumbUrl);
    this.zoomItems = list.map((c) => ({
      url: c.thumbUrl || "",
      sub: c.no_face
        ? "En esta foto no se ve bien la cara"
        : c.score !== null
          ? `Parecido ${Math.round(c.score * 100)}% · ${timesSeen(c.sightings)}`
          : timesSeen(c.sightings),
      faceBox: c.face_box && c.face_box.length === 4 ? c.face_box : null,
      guestId: c.guest_id,
      captureId: 0,
    }));
    this.zoomNoun = "Cara reconocida";
    this.openZoomAt(list.findIndex((c) => c.guest_id === cluster.guest_id));
  }

  /** Open the lightbox on an archived ledger photo (the "re-do the soup" grid) —
   * big enough to actually judge, with Delete right there. */
  openCaptureFace(cap: FaceCapture) {
    if (!cap?.imageUrl) return;
    const list = this.state.memberCaptures.filter((c) => c.imageUrl);
    this.zoomItems = list.map((c) => ({
      url: c.imageUrl || "",
      sub: `${captureKindLabel(c.kind)}${c.score !== null ? ` · parecido ${Math.round(c.score * 100)}%` : ""} · ${captureWhen(c.ts)}`,
      faceBox: null,
      guestId: "",
      captureId: c.id,
    }));
    this.zoomNoun = "Foto guardada";
    this.openZoomAt(list.findIndex((c) => c.id === cap.id));
  }

  private openZoomAt(index: number) {
    if (!this.zoomItems.length) return;
    this.state.zoomOpen = true;
    setViewerNavHidden(true); // the phone nav bar can't be out-stacked from here — hide it
    this.renderZoomAt(Math.max(0, index));
    this.bindZoomGestures();
  }

  private renderZoomAt(index: number) {
    const list = this.zoomItems;
    if (!list.length) return;
    const i = Math.max(0, Math.min(index, list.length - 1));
    const item = list[i];
    this.state.zoomIndex = i;
    this.state.zoomCount = list.length;
    this.state.zoomHasPrev = i > 0;
    this.state.zoomHasNext = i < list.length - 1;
    this.state.zoomGuestId = item.guestId;
    this.state.zoomCaptureId = item.captureId;
    this.state.zoomUrl = item.url;
    this.state.zoomLabel = `${this.zoomNoun} ${i + 1} / ${list.length}`;
    this.state.zoomSub = item.sub;
    this.state.zoomFaceBox = item.faceBox;
    // Re-run ring placement once the (new) image has loaded.
    requestAnimationFrame(() => this.positionZoomRing());
  }

  private positionZoomRing() {
    this.positionRing(".face-zoom-img", ".face-zoom-ring", this.state.zoomFaceBox,
                      () => this.positionZoomRing());
  }

  zoomNext() {
    if (this.state.zoomHasNext) this.renderZoomAt(this.state.zoomIndex + 1);
  }

  zoomPrev() {
    if (this.state.zoomHasPrev) this.renderZoomAt(this.state.zoomIndex - 1);
  }

  /** Tear down the lightbox + its gesture listeners (called by closeFace). */
  closeZoom() {
    this.state.zoomOpen = false;
    this.state.zoomGuestId = "";
    this.state.zoomCaptureId = 0;
    this.zoomGesturesOff?.();
    this.zoomGesturesOff = null;
    this.zoomItems = [];
    setViewerNavHidden(false);
  }

  /** The same "Not me" CTA the thumbnail carries, from inside the full-image viewer:
   * detach this face from the member, drop it from the open collection, and advance to
   * the next (or close when it was the last one). */
  async zoomDetach() {
    const id = this.state.zoomGuestId;
    if (!id) return;
    await this.detachClusterAction(id); // un-merge + back to review + refresh roster
    this.dropZoomItem((item) => item.guestId !== id);
  }

  /** "Delete photo" from inside the viewer — remove the archived ledger photo
   * (permanently) and advance, mirroring zoomDetach for the captures collection. */
  async zoomDeleteCapture() {
    const id = this.state.zoomCaptureId;
    if (!id) return;
    await this.deleteCaptureAction(id);
    this.dropZoomItem((item) => item.captureId !== id);
  }

  private dropZoomItem(keep: (item: { guestId: string; captureId: number }) => boolean) {
    this.zoomItems = this.zoomItems.filter(keep);
    if (!this.zoomItems.length) {
      this.closeZoom();
      return;
    }
    this.renderZoomAt(Math.min(this.state.zoomIndex, this.zoomItems.length - 1));
  }

  /** ← / → (and swipe) page through the collection; Esc closes. Listeners live on
   * document so they survive bindrjs re-renders; torn down on close. Mirrors the
   * review card's gesture handling but navigates instead of answering. */
  private bindZoomGestures() {
    this.zoomGesturesOff?.(); // never stack listeners across reopens
    let startX = 0;
    let dragging = false;
    const onStart = (e: TouchEvent) => {
      if (!(e.target as HTMLElement | null)?.closest?.(".face-zoom-card")) return;
      dragging = true;
      startX = e.touches[0].clientX;
    };
    const onEnd = (e: TouchEvent) => {
      if (!dragging) return;
      dragging = false;
      const dx = (e.changedTouches[0]?.clientX ?? startX) - startX;
      if (Math.abs(dx) > 50) (dx < 0 ? this.zoomNext() : this.zoomPrev());
    };
    const onKey = (e: KeyboardEvent) => {
      if (!this.state.zoomOpen) return;
      if (e.key === "Escape") this.closeZoom();
      else if (e.key === "ArrowRight") this.zoomNext();
      else if (e.key === "ArrowLeft") this.zoomPrev();
    };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("keydown", onKey);
    this.zoomGesturesOff = () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("keydown", onKey);
    };
  }

  private async answerReview(
    action: "me" | "yes" | "no" | "skip" | "discard" | "assign" | "nameguest",
    value?: string
  ) {
    const card = this.reviewQueue[this.reviewCursor];
    if (!card || this.state.reviewBusy) return;
    this.state.reviewBusy = true;
    try {
      if (action === "me") {
        const me = this.state.households.find((u) => u.id === this.state.meId);
        await promoteGuest(card.guest_id, this.state.meId, me?.displayName);
      } else if (action === "yes") {
        // Confirm the suggestion: a guest card merges into the named guest (so
        // "Abuela" keeps being recognised instead of respawning as Person N); a
        // member card promotes into that member — mine OR another member's, since
        // any of us can answer for the household.
        if (card.suggested?.kind === "guest") {
          await mergeGuest(card.guest_id, card.suggested.id);
        } else {
          const id = card.suggested?.id || this.state.meId;
          const member = this.state.households.find((u) => u.id === id);
          await promoteGuest(card.guest_id, id,
            member?.displayName || card.suggested?.name || undefined);
        }
      } else if (action === "assign") {
        // "It's someone else…" — a household member or a named guest.
        if (!value) { this.state.reviewBusy = false; return; }
        if (value.startsWith("guest:")) {
          await mergeGuest(card.guest_id, value);
        } else {
          const member = this.state.households.find((u) => u.id === value);
          await promoteGuest(card.guest_id, value, member?.displayName);
        }
      } else if (action === "nameguest") {
        // A brand-new guest: label them once; from now on the tiers recognise
        // them ("Is this <name>?" / silent merge) across re-appearances.
        const name = (value || "").trim();
        if (!name) { this.state.reviewBusy = false; return; }
        await nameGuest(card.guest_id, name);
      } else if (action === "no") {
        // "Not them" sticks: this cluster is never suggested as that identity
        // again — it falls to the next-best identity or the everyone-reviews tier.
        await rejectFaceSuggestion(
          card.guest_id,
          card.suggested?.id || this.state.meId
        );
      } else if (action === "discard") {
        await forgetGuest(card.guest_id);
      } // skip = defer, nothing recorded
      this.state.reviewMsg = "";
    } catch (err: any) {
      this.state.reviewMsg = err?.message || "No se pudo guardar esa respuesta";
      this.state.reviewBusy = false;
      return;
    }
    this.recordAnswerTrail(action, card, value);
    this.state.reviewBusy = false;
    this.presentReviewCard(this.reviewCursor + 1);
  }

  /** Keep the LAST recorded answer visible in the overlay header ("Person 12 →
   * Ana") — with Undo when it was a member assign — so a mis-tap in a fast run is
   * noticed on the very next card, not ten Anas later. Skips leave no trail
   * (nothing was recorded). */
  private lastAssign: ReviewCard | null = null;

  private recordAnswerTrail(
    action: "me" | "yes" | "no" | "skip" | "discard" | "assign" | "nameguest",
    card: ReviewCard,
    value?: string
  ) {
    if (action === "skip") return; // deferred, nothing to undo or regret
    const memberName = (id: string) => {
      const u = this.state.households.find((m) => m.id === id);
      return u ? u.displayName || u.username : id;
    };
    let target = "";
    let assignedTo = ""; // non-empty = a member promote happened (undoable)
    if (action === "me") {
      assignedTo = this.state.meId;
      target = memberName(this.state.meId);
    } else if (action === "yes") {
      if (card.suggested?.kind === "member") assignedTo = card.suggested.id;
      target = card.suggested?.name || (card.suggested ? memberName(card.suggested.id) : "");
    } else if (action === "assign" && value) {
      if (!value.startsWith("guest:")) assignedTo = value;
      target = value.startsWith("guest:")
        ? this.state.namedGuests.find((g) => g.id === value)?.label || "un invitado"
        : memberName(value);
    } else if (action === "nameguest") {
      target = `invitado nuevo «${value}»`;
    } else if (action === "no") {
      target = `no es ${card.suggested?.name || memberName(card.suggested?.id || this.state.meId)}`;
    } else if (action === "discard") {
      target = "descartada";
    }
    this.lastAssign = assignedTo ? card : null;
    this.state.reviewLast = `${personLabel(card.label)} → ${target}`;
    this.state.reviewLastUndoable = !!assignedTo;
  }

  /** Undo the last member assign: detach the cluster WITHOUT a "not them" brand
   * (an oops is not a rejection), put the card back under the cursor, and re-ask
   * it. Only member promotes are cleanly reversible — guest merges fold centroids
   * and discards delete — so only those get the button. */
  async reviewUndo() {
    const card = this.lastAssign;
    if (!card || this.state.reviewBusy) return;
    this.state.reviewBusy = true;
    try {
      await undoPromote(card.guest_id);
    } catch (err: any) {
      this.state.reviewMsg = err?.message || "No se pudo deshacer";
      this.state.reviewBusy = false;
      return;
    }
    this.lastAssign = null;
    this.state.reviewLast = "";
    this.state.reviewLastUndoable = false;
    this.state.reviewMsg = "";
    this.reviewQueue.splice(this.reviewCursor, 0, card);
    this.state.reviewCount = this.reviewQueue.length;
    this.state.reviewBusy = false;
    this.presentReviewCard(this.reviewCursor); // re-ask the undone card
  }

  reviewMe() { this.answerReview("me"); }
  reviewYes() { this.answerReview("yes"); }
  reviewNo() { this.answerReview("no"); }
  reviewSkip() { this.answerReview("skip"); }
  reviewDiscard() { this.answerReview("discard"); }
  reviewAssign(id: string) {
    if (id) this.answerReview("assign", id);
  }
  reviewNameGuest(name: string) {
    this.answerReview("nameguest", name);
  }

  /** Tinder-style input: swipe right = the highlighted answer (the suggestion if
   * any, else "it's me"), swipe left = "not sure" — identical on every card; ⇄
   * arrow keys mirror it, Esc closes. The drag moves the card via direct style
   * writes (no state churn → no re-render per frame); listeners live on document
   * so they survive bindrjs region re-renders. */
  private bindReviewGestures() {
    this.reviewGesturesOff?.(); // never stack listeners across reopens
    let startX = 0;
    let dragging = false;
    const cardEl = () =>
      document.querySelector<HTMLElement>(".review-card");
    // Gestures are the SAME on every card (part of the stable-CTA posture):
    // left = "not sure" (defer — a deliberate "not them" is the quiet reject
    // button), right = the highlighted answer (the suggestion when there is one,
    // else "it's me"; nothing when I already said "not me" on the cluster).
    const swipeLeft = () => this.reviewSkip();
    const swipeRight = () =>
      this.state.reviewTier === "suggest"
        ? this.reviewYes()
        : this.state.reviewMeShown ? this.reviewMe() : undefined;

    const onStart = (e: TouchEvent) => {
      if (!(e.target as HTMLElement | null)?.closest?.(".review-card")) return;
      dragging = true;
      startX = e.touches[0].clientX;
    };
    const onMove = (e: TouchEvent) => {
      if (!dragging) return;
      const dx = e.touches[0].clientX - startX;
      const el = cardEl();
      if (el) {
        el.style.transition = "none";
        el.style.transform = `translateX(${dx}px) rotate(${dx / 24}deg)`;
        el.dataset.swipe = dx > 40 ? "yes" : dx < -40 ? "no" : "";
      }
    };
    const onEnd = (e: TouchEvent) => {
      if (!dragging) return;
      dragging = false;
      const dx = (e.changedTouches[0]?.clientX ?? startX) - startX;
      const el = cardEl();
      if (Math.abs(dx) > 90 && this.state.reviewHasCard && !this.state.reviewBusy) {
        if (dx > 0) swipeRight();
        else swipeLeft();
        // answering re-renders a fresh, untransformed card — nothing to reset
      } else if (el) {
        el.style.transition = "transform 0.18s ease";
        el.style.transform = "";
        el.dataset.swipe = "";
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (!this.state.reviewOpen) return;
      if (e.key === "Escape") this.closeReview();
      if (!this.state.reviewHasCard || this.state.reviewBusy) return;
      if (e.key === "ArrowRight") swipeRight();
      if (e.key === "ArrowLeft") swipeLeft();
    };

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: true });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("keydown", onKey);
    this.reviewGesturesOff = () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("keydown", onKey);
    };
  }

  async refresh() {
    try {
      this.state.households = await listUsers();
    } catch (err: any) {
      this.state.householdError = err?.message || "No se pudo cargar la familia";
    } finally {
      this.state.householdsLoading = false;
    }
  }

  async add() {
    const username = (this.state.newUsername || "").trim();
    const password = this.state.newPassword || "";
    if (!username || !password) {
      this.state.householdError = "Faltan el usuario y la contraseña";
      return;
    }
    try {
      await createUser({
        username,
        displayName: (this.state.newDisplayName || "").trim() || undefined,
        password,
      });
      this.state.newUsername = "";
      this.state.newDisplayName = "";
      this.state.newPassword = "";
      this.state.householdError = "";
      await this.refresh();
      showToaster({ from: "bottom", message: "Integrante agregado", timer: 1800 });
    } catch (err: any) {
      this.state.householdError = err?.message || "No se pudo agregar al integrante";
    }
  }

  async remove(id: string) {
    try {
      await deleteUser(id);
      await this.refresh();
    } catch (err: any) {
      this.state.householdError = err?.message || "No se pudo quitar al integrante";
    }
  }

  /** Self-service password change for the signed-in member. */
  async changeOwnPassword() {
    const current = this.state.pwCurrent || "";
    const next = this.state.pwNew || "";
    if (!current || !next) {
      this.state.pwError = "Escribe tu contraseña actual y la nueva";
      return;
    }
    try {
      await changePassword(current, next);
      this.state.pwCurrent = "";
      this.state.pwNew = "";
      this.state.pwError = "";
      showToaster({ from: "bottom", message: "Contraseña cambiada", timer: 1800 });
    } catch (err: any) {
      this.state.pwError = err?.message || "No se pudo cambiar la contraseña";
    }
  }

  // ── Voice ID (guided conversational enrollment) ───────────────────────────
  // Instead of a single blind recording, enrollment is a short chat: the member reads
  // a request to Aura, a live waveform shows the mic is hearing them, the sample is
  // enrolled, and Aura answers back in her real voice. Each line adds one sample to
  // the running-mean profile; the script is phonetically varied for a richer print.
  private voice?: VoiceSession;

  async startVoiceEnroll() {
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
    this.voice = session;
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

  /** Record + enroll the current line, then let Aura reply and advance the script. */
  async recordVoiceLine() {
    const session = this.voice;
    if (!session || this.state.enrollPhase !== "ready") return;
    const line = VOICE_SCRIPT[this.state.enrollStep - 1];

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
      return;
    }
    // Near-silence → retry the same line rather than enrolling a dud sample.
    if (result.peak < MIN_VOICE_PEAK) {
      this.state.enrollHint = "Casi no te escuché. Habla un poco más fuerte y repite esta frase.";
      this.state.enrollPhase = "ready";
      return;
    }

    this.state.enrollPhase = "saving";
    this.state.enrollHint = "";
    try {
      const wav = await blobToWav16k(result.blob);
      const { samples } = await enrollVoiceprint(wav);
      this.state.voiceSamples = samples;
    } catch (err: any) {
      this.state.enrollMsg = err?.message || "No se pudo registrar tu voz";
      this.state.enrollPhase = "ready";
      return;
    }

    // Aura answers the request out loud — the payoff that makes this feel like talking
    // to the house, not filling a form.
    this.state.enrollPhase = "aura";
    this.state.enrollReply = line.reply;
    await speakAura(line.reply);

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
  cancelVoiceEnroll() {
    this.voice?.close();
    this.voice = undefined;
    this.state.enrollActive = false;
    this.state.enrollPhase = "ready";
    this.state.enrollStep = 0;
    this.state.enrollAsk = "";
    this.state.enrollReply = "";
    this.state.enrollHint = "";
  }

  async forgetVoice() {
    try {
      await forgetVoiceprint();
      this.state.voiceSamples = 0;
      this.state.enrollMsg = "Tu voz se olvidó";
    } catch (err: any) {
      this.state.enrollMsg = err?.message || "No se pudo olvidar tu voz";
    }
  }

  // ── Face ID (guided multi-angle enrollment) ───────────────────────────────
  // A live preview the member can actually see themselves in (centred in an oval
  // guide) replaces the old blind one-frame grab. We walk through a few poses, give
  // live coaching (lighting / face-in-frame), and capture one sample per pose. Where
  // the browser can detect faces we auto-capture once framed + steady; otherwise the
  // member taps Capture. The vision-service keeps the embeddings keyed to their id.
  private face?: FaceSession;
  private faceLoop = 0;
  private faceSteadySince = 0;
  private faceCountTimer = 0;
  private faceBusy = false; // a capture/countdown is in flight (don't double-fire)

  async startFaceEnroll() {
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
    this.face = session;
    this.state.faceAuto = session.hasDetector;
    this.runFaceLoop();
  }

  /** Coaching/auto-capture loop: assess the frame ~5×/s, drive the ready ring, and —
   *  when a face stays framed and steady — count down and capture hands-free. */
  private runFaceLoop() {
    window.clearInterval(this.faceLoop);
    this.faceLoop = window.setInterval(async () => {
      const session = this.face;
      if (!session || this.state.facePhase === "saving" || this.faceBusy) return;
      const a = await session.assess();
      // Write-if-changed: this ticks 5×/s and bindrjs runs the full change
      // pipeline even for identical values (audit D10).
      if (this.state.faceReady !== a.faceOk) this.state.faceReady = a.faceOk;
      if (this.state.faceHint !== a.hint) this.state.faceHint = a.hint;
      if (!session.hasDetector) return; // manual capture mode — no auto countdown
      if (a.faceOk) {
        if (!this.faceSteadySince) this.faceSteadySince = performance.now();
        if (performance.now() - this.faceSteadySince > FACE_STEADY_MS && this.state.faceCount === 0) {
          this.beginFaceCountdown();
        }
      } else {
        this.faceSteadySince = 0;
        this.cancelFaceCountdown();
      }
    }, 200);
  }

  private beginFaceCountdown() {
    window.clearInterval(this.faceCountTimer);
    this.state.faceCount = 3;
    this.faceCountTimer = window.setInterval(() => {
      // Abort if the face left the frame mid-count.
      if (!this.state.faceReady) {
        this.cancelFaceCountdown();
        return;
      }
      this.state.faceCount -= 1;
      if (this.state.faceCount <= 0) {
        window.clearInterval(this.faceCountTimer);
        this.faceCountTimer = 0;
        void this.captureFacePose();
      }
    }, 700);
  }

  private cancelFaceCountdown() {
    if (this.faceCountTimer) {
      window.clearInterval(this.faceCountTimer);
      this.faceCountTimer = 0;
    }
    if (this.state.faceCount !== 0) this.state.faceCount = 0;
  }

  /** Capture the current pose (auto at end of countdown, or the manual Capture tap). */
  async captureFacePose() {
    const session = this.face;
    if (!session || this.faceBusy || this.state.facePhase !== "preview") return;
    this.faceBusy = true;
    this.cancelFaceCountdown();
    this.faceSteadySince = 0;
    this.state.facePhase = "saving";
    this.state.faceHint = "";
    try {
      const jpeg = await session.capture();
      const { samples } = await enrollFace(jpeg);
      this.state.faceSamples = samples;
    } catch (err: any) {
      this.state.faceMsg = err?.message || "No se pudo tomar la foto";
      this.state.facePhase = "preview";
      this.faceBusy = false;
      return;
    }

    if (this.state.faceStep >= this.state.faceTotal) {
      window.clearInterval(this.faceLoop);
      this.faceLoop = 0;
      this.state.facePhase = "done";
      this.state.faceMsg = `Listo, tu cara quedó registrada (${samplesText(this.state.faceSamples)}).`;
      if (this.state.peopleEnabled) this.refreshPeople();
    } else {
      this.state.faceStep += 1;
      const pose = FACE_POSES[this.state.faceStep - 1];
      this.state.facePose = pose.label;
      this.state.facePoseHint = pose.hint;
      this.state.faceReady = false;
      this.state.facePhase = "preview";
    }
    this.faceBusy = false;
  }

  /** Close a face session — used by both "Cancel" mid-flow and "Done" at the end. */
  cancelFaceEnroll() {
    window.clearInterval(this.faceLoop);
    this.faceLoop = 0;
    this.cancelFaceCountdown();
    this.faceSteadySince = 0;
    this.faceBusy = false;
    this.face?.close();
    this.face = undefined;
    this.state.faceActive = false;
    this.state.facePhase = "preview";
    this.state.faceStep = 0;
    this.state.facePose = "";
    this.state.facePoseHint = "";
    this.state.faceHint = "";
    this.state.faceReady = false;
    this.state.faceCount = 0;
  }

  async forgetFace() {
    try {
      await forgetFace();
      this.state.faceSamples = 0;
      this.state.faceMsg = "Tu cara se olvidó";
    } catch (err: any) {
      this.state.faceMsg = err?.message || "No se pudo olvidar tu cara";
    }
  }

  async signOut() {
    await logout();
    window.location.reload();
  }
}

export const HouseholdService = new HouseholdServiceClass();
export type { SessionUser };
