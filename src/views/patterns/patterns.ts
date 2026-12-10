import { Component } from "../../core/component";
import template from "./patterns.html?raw";
import type { HubPattern, HubScore, PatternsState } from "./patterns.model";
import { KINDS, buildGroups, dismissPattern, fetchPatterns, scoreLine } from "./patterns.service";

/**
 * «Patrones» — what the night job found that repeats in the house (docs/plans/PATTERNS.md): devices changed by
 * hand, rooms that fill, people the cameras see, repeats said in talk. The owner's alone. Nothing here changes what
 * the house does; the one action is to throw a pattern out.
 */
class PatternsContentClass extends Component<PatternsState> {
  private patterns: HubPattern[] = [];
  private score: HubScore | null = null;
  private kinds = new Set<string>();
  private loadSeq = 0;

  mount() {
    this.patterns = [];
    this.score = null;
    this.kinds = new Set();
    this.createBind({
      id: "patterns",
      template,
      bind: {
        groups: [],
        filters: this.filters(),
        score: "",
        loaded: false,
        empty: false,
        error: "",
        busy: false,
        toggle: (kind: string) => this.toggle(kind),
        dismiss: (id: number) => this.dismiss(id),
      },
    });
    this.load();
  }

  private filters() {
    return KINDS.map(([kind, label]) => ({ kind, label, cls: this.kinds.has(kind) ? "active" : "" }));
  }

  private async load() {
    const seq = ++this.loadSeq;
    try {
      const patternsRead = await fetchPatterns();
      if (!this.mounted || seq !== this.loadSeq) return;
      this.patterns = patternsRead.patterns; this.score = patternsRead.score;
      this.bind.error = "";
    } catch {
      if (!this.mounted || seq !== this.loadSeq) return;
      this.bind.error = "No pude leer los patrones.";
    }
    this.bind.loaded = true;
    this.render();
  }

  /** Reassign the whole array; a keyed loop that shrinks (a row moved to Descartados) can throw mid-rebind
   * (DESIGN.md §7): assign inside try/catch, check what was drawn, and assign once more when it disagrees. */
  private render() {
    const groups = buildGroups(this.patterns, this.kinds);
    this.bind.score = scoreLine(this.score);
    this.bind.filters = this.filters();
    this.bind.empty = this.patterns.length === 0;
    const assign = () => { try { this.bind.groups = groups; } catch { /* corrected below */ } };
    assign();
    setTimeout(() => {
      if (!this.mounted) return;
      const drawn = document.querySelectorAll("#patterns .pat-row").length;
      if (drawn !== groups.reduce((total, group) => total + group.rows.length, 0)) assign();
    }, 60);
  }

  private toggle(kind: string) {
    if (this.kinds.has(kind)) this.kinds.delete(kind); else this.kinds.add(kind);
    this.render();
  }

  private async dismiss(id: number) {
    if (this.bind.busy) return;
    this.bind.busy = true;
    try {
      await dismissPattern(id);
      this.bind.error = "";
      const pattern = this.patterns.find((other) => other.id === id);
      if (pattern) pattern.state = "dismissed";
    } catch (error: any) {
      if (this.mounted) this.bind.error = error?.message || "No se pudo descartar";
    }
    if (!this.mounted) return;
    this.bind.busy = false;
    this.render();
  }
}

export const PatternsContent = new PatternsContentClass();
