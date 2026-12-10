import { Component } from "../../core/component";
import template from "./profiles.html?raw";
import type { HubProfile, ProfilesState } from "./profiles.model";
import { buildProfiles, fetchProfiles, forgetNoted } from "./profiles.service";

/**
 * «Perfiles» — how each member prefers to deal with Catalina, as the house has noted it (nlu/profiles.py):
 * what is counted from their conversations with her, each way of being answered with the evidence behind it,
 * and the names they give things. The owner sees every card; any other member only their own (the hub
 * decides). A thing noted wrongly can be thrown out here. Nothing reads these cards to change what Catalina
 * does: the screen is for looking.
 */
class ProfilesContentClass extends Component<ProfilesState> {
  private profiles: HubProfile[] = [];
  private need = 3;
  private loadSeq = 0;

  mount() {
    this.profiles = [];
    this.createBind({
      id: "profiles",
      template,
      bind: {
        profiles: [],
        loaded: false,
        error: "",
        busy: false,
        forget: (kind: string, id: number) => this.forget(kind, id),
      },
    });
    this.load();
  }

  private async load() {
    const seq = ++this.loadSeq;
    try {
      const result = await fetchProfiles();
      if (!this.mounted || seq !== this.loadSeq) return;
      this.profiles = result.profiles; this.need = result.need;
      this.bind.error = "";
    } catch {
      if (!this.mounted || seq !== this.loadSeq) return;
      this.bind.error = "No pude leer los perfiles.";
    }
    this.bind.loaded = true;
    this.render();
  }

  /** Reassign the whole array; a keyed loop that shrinks (a note thrown out) can throw mid-rebind (DESIGN.md §7):
   * assign inside try/catch, check what was drawn, and assign once more when it disagrees. */
  private render() {
    const view = buildProfiles(this.profiles, this.need);
    const assign = () => { try { this.bind.profiles = view; } catch { /* corrected below */ } };
    assign();
    setTimeout(() => {
      if (!this.mounted) return;
      const drawn = document.querySelectorAll("#profiles .profile-note, #profiles .profile-name").length;
      if (drawn !== view.reduce((total, profile) => total + profile.notes.length + profile.names.length + (profile.hasBirthday ? 1 : 0), 0)) assign();
    }, 60);
  }

  private async forget(kind: string, id: number) {
    if (this.bind.busy) return;
    this.bind.busy = true;
    try {
      await forgetNoted(kind, id);
      this.bind.error = "";
    } catch (error: any) {
      if (this.mounted) this.bind.error = error?.message || "No se pudo quitar";
    }
    if (!this.mounted) return;
    this.bind.busy = false;
    await this.load();
  }
}

export const ProfilesContent = new ProfilesContentClass();
