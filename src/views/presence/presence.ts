import { Component } from "../../core/component";
import { bus } from "../../core/bus";
import { fetchHome, fetchHomeRecord, type HomeNow, type PhoneRecord } from "../../utils/home";
import template from "./presence.html?raw";
import type { PresenceState } from "./presence.model";
import { RANGES, houseView, memberView } from "./presence.service";

/**
 * «Presencia» — who is home, and how well each paired phone tells it (the hub's `GET /home` and `/home/record`): every
 * silence of every phone on a day-by-day track, so the wait before someone counts as out is set from the family's own
 * phones. The owner's, under «Más → Avanzado». Read only; a phone is paired by its member in Ajustes.
 */
class PresenceContentClass extends Component<PresenceState> {
  private days = 7;
  private loadSeq = 0;
  private off?: () => void;

  mount() {
    this.createBind({
      id: "presence",
      template,
      bind: {
        house: "", houseTone: "quiet", houseSay: "",
        members: [],
        ranges: this.ranges(),
        loaded: false, watching: true, error: "",
        pick: (days: number) => this.pick(days),
      },
    });
    this.off = bus.on("home:changed", () => { if (this.mounted) this.load(); });
    this.load();
  }

  unmount() {
    this.off?.();
    this.off = undefined;
    super.unmount();
  }

  private ranges() {
    return RANGES.map(([days, label]) => ({ days, label, cls: days === this.days ? "active" : "" }));
  }

  private pick(days: number) {
    if (days === this.days) return;
    this.days = days;
    this.bind.ranges = this.ranges();
    this.load();
  }

  private async load() {
    const seq = ++this.loadSeq;
    let home: HomeNow | null = null;
    let record: { awayAfterS: number; phones: PhoneRecord[] } = { awayAfterS: 600, phones: [] };
    try {
      [home, record] = await Promise.all([fetchHome(), fetchHomeRecord(this.days)]);
      if (!this.mounted || seq !== this.loadSeq) return;
      this.bind.error = "";
    } catch {
      if (!this.mounted || seq !== this.loadSeq) return;
      this.bind.error = "No pude leer quién está en casa.";
    }
    this.bind.watching = !!home;
    if (home) {
      const house = houseView(home);
      this.bind.house = house.house; this.bind.houseTone = house.tone; this.bind.houseSay = house.say;
    }
    const views = (home?.members ?? []).map((member) => memberView(member, record.phones.find((phoneRecord) => phoneRecord.user === member.id), record.awayAfterS, this.days));
    // Reassign the whole array; a keyed loop that shrinks can throw mid-rebind (DESIGN.md §7).
    const assign = () => { try { this.bind.members = views; } catch { /* corrected below */ } };
    assign();
    this.bind.loaded = true;
    setTimeout(() => {
      if (!this.mounted) return;
      if (document.querySelectorAll("#presence .pres-card").length !== views.length) assign();
    }, 60);
  }
}

export const PresenceContent = new PresenceContentClass();
