import { Component } from "../../core/component";
import template from "./batteries.html?raw";
import type { BatteriesState, HubBatteryBoard } from "./batteries.model";
import { RANGES, boardView, fetchBatteryReport } from "./batteries.service";

/**
 * «Baterías» — how each battery board lives on its sun (the hub's `GET /battery-report`): what each day's sun puts
 * in and each night takes out, measured at rest, and which boards need a sunnier spot or a look. The owner's, under
 * «Más → Avanzado». Read only.
 */
class BatteriesContentClass extends Component<BatteriesState> {
  private days = 7;
  private loadSeq = 0;

  mount() {
    this.createBind({
      id: "batteries",
      template,
      bind: {
        boards: [],
        ranges: this.ranges(),
        loaded: false,
        empty: false,
        error: "",
        pick: (days: number) => this.pick(days),
      },
    });
    this.load();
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
    let boards: HubBatteryBoard[] = [];
    try {
      boards = await fetchBatteryReport(this.days);
      if (!this.mounted || seq !== this.loadSeq) return;
      this.bind.error = "";
    } catch {
      if (!this.mounted || seq !== this.loadSeq) return;
      this.bind.error = "No pude leer las baterías.";
    }
    const views = boards.map((board) => boardView(board));
    this.bind.empty = views.length === 0;
    // Reassign the whole array; a keyed loop that shrinks can throw mid-rebind (DESIGN.md §7): assign inside
    // try/catch, check what was drawn, and assign once more when it disagrees.
    const assign = () => { try { this.bind.boards = views; } catch { /* corrected below */ } };
    assign();
    this.bind.loaded = true;
    setTimeout(() => {
      if (!this.mounted) return;
      if (document.querySelectorAll("#batteries .bat-card").length !== views.length) assign();
    }, 60);
  }
}

export const BatteriesContent = new BatteriesContentClass();
