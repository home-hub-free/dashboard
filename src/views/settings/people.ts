import { showToaster } from "../../components/popup-message/popup-message";
import { plainData } from "../../core/plain-data";
import { deleteFaceCapture, detachCluster as detachMemberCluster, getFaceThresholds, listFaceCaptures, listMemberClusters, listPeople, rebuildFaceProfile, setFaceThresholds } from "../../utils/server/faces";
import { forgetGuest } from "../../utils/server/face-review";
import type { HouseholdServiceClass } from "./household.service";
import { captureKindLabel, photos } from "./settings.words";

/**
 * The people the cameras know (labeling lives in the review flow; the list just shows it),
 * each member's recognized faces and archived photos, and the recognition thresholds.
 */
export class PeopleRoster {
  constructor(private household: HouseholdServiceClass) {}

  private get state() {
    return this.household.state;
  }

  async refresh() {
    const all = await listPeople();
    // Named guests are review targets ("It's Abuela") — surfaced in the card's
    // someone-else picker alongside household members.
    this.state.namedGuests = all.filter((person) => person.class === "guest" && person.named);
    // The roster shows identities a human has vouched for: household + named
    // guests. Unnamed clusters ARE the review queue — rendering all ~150 of them
    // here too (rows + thumb fetches, rebuilt on every refresh) was the main
    // settings lag at big queue sizes, and rows nobody can act on beyond
    // "Forget" carried no information the banner count doesn't.
    this.state.people = all.filter((person) => person.class === "household" || person.named);
  }

  /** Forget a labelled guest — the mistake-eraser now that per-row labeling is
   * gone: delete the cluster and the person re-enters review on their next
   * sighting. Admin-gated server-side. */
  async forgetPerson(id: string) {
    try {
      await forgetGuest(id);
      this.state.peopleMsg = "Olvidada. Se volverá a revisar si las cámaras la ven";
      await this.refresh();
      await this.household.review.refresh();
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

  async detachCluster(guestId: string) {
    try {
      await detachMemberCluster(guestId);
      // plainData: filtering a bound array yields the surviving item PROXIES —
      // reassigning them verbatim makes bindrjs wrap each survivor in another
      // proxy layer per action (audit D9).
      this.state.memberClusters = this.state.memberClusters
        .filter((cluster) => cluster.guest_id !== guestId)
        .map(plainData);
      this.state.peopleMsg = "Quitada. Esa cara regresa a la lista por revisar";
      await this.household.review.refresh();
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
    this.state.memberCaptures = captures.map((faceCapture) => ({ ...faceCapture, kindLabel: captureKindLabel(faceCapture.kind) }));
    this.state.capturesTotal = total;
    this.state.photosBusy = false;
  }

  async deleteCapture(id: number) {
    try {
      await deleteFaceCapture(id);
      // plainData: same survivor-reproxy hazard as detachCluster (audit D9).
      this.state.memberCaptures = this.state.memberCaptures
        .filter((item) => item.id !== id)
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
      const member = this.state.households.find((user) => user.id === userId);
      const samples = await rebuildFaceProfile(userId, member?.displayName);
      this.state.rebuildArmed = false;
      showToaster({
        from: "bottom",
        message: `Perfil armado de nuevo con ${photos(samples)}`,
        timer: 2200,
      });
      await this.refresh();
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
}
