import { PresenceService } from "./presence.service";
import { showToaster } from "../../components/popup-message/popup-message";
import { changePassword, createUser, currentUser, deleteUser, listUsers, logout } from "../../utils/auth";
import { FaceEnroll } from "./face-enroll";
import { FaceReview } from "./face-review";
import { FaceZoom } from "./face-zoom";
import { PeopleRoster } from "./people";
import type { SettingsState } from "./settings.model";
import { setViewerNavHidden } from "./settings.words";
import { VoiceEnroll } from "./voice-enroll";

/**
 * Household roster management for the assistant settings view: list members,
 * add a new one, tweak a member's display name (the prefs the house
 * reads), remove a member, and sign out. State lives on the assistant bind so
 * bindrjs re-renders; arrays are reassigned (not mutated) so the proxy notices.
 * The member's Voice ID and Face ID, the people the cameras know, the face
 * review and the photo viewer each drive their part of the same bind.
 */
export class HouseholdServiceClass {
  state!: SettingsState;
  readonly voice = new VoiceEnroll(this);
  readonly face = new FaceEnroll(this);
  readonly people = new PeopleRoster(this);
  readonly review = new FaceReview(this);
  readonly zoom = new FaceZoom(this);

  attach(state: SettingsState) {
    this.state = state;
    this.state.meId = currentUser()?.id || "";
    this.refresh();
    this.voice.refreshSamples();
    this.face.refreshSamples();
  }

  /** Release everything that lives OUTSIDE the bind when the Settings view
   * unmounts (tab switch) with a flow still open — the DOM is swapped without
   * the review's or the viewer's close, or an enrollment's cancel, ever running.
   * Left behind, the document-level gesture listeners survive per occurrence,
   * each retaining the whole dead bind graph — and the leaked keydown still saw
   * reviewOpen=true, so arrow keys on OTHER tabs kept firing real promote/reject
   * answers. The nav-hiding body class and any live mic/camera enrollment session
   * are the same class of escapee. No network refreshes here — the next attach()
   * refetches anyway. */
  detach() {
    this.review.release();
    this.zoom.release();
    setViewerNavHidden(false);
    this.voice.cancel();
    this.face.cancel();
  }

  async refresh() {
    try {
      this.state.households = PresenceService.decorate(await listUsers());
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

  async signOut() {
    await logout();
    window.location.reload();
  }
}

export const HouseholdService = new HouseholdServiceClass();
