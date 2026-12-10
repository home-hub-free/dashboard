import { Component } from "../../core/component";
import { bus } from "../../core/bus";
import template from "./lists.html?raw";
import type { HubList, ListsState } from "./lists.model";
import { addItem, buildLists, fetchLists, makeList, removeItem, removeList } from "./lists.service";

/**
 * «Listas» — the household's lists (the súper, the mandado, pendientes) as the hub keeps them. The same
 * lists Catalina writes by voice or chat: this screen reads `/lists` and refetches on every `lists:changed`
 * bus event (the hub's `lists-update` socket mirror), so a thing noted by voice shows up without a reload.
 * Tapping a thing takes it off its list. A list can be made empty, by name.
 */
class ListsContentClass extends Component<ListsState> {
  private lists: HubList[] = [];
  private confirmingId: string | null = null;
  private unsubscribe?: () => void;
  private loadSeq = 0;

  mount() {
    this.lists = [];
    this.confirmingId = null;
    this.createBind({
      id: "lists",
      template,
      bind: {
        lists: [],
        loaded: false,
        none: false,
        error: "",
        busy: false,
        addKey: (event: KeyboardEvent, listId: string) => { if (event.key === "Enter") this.add(listId); },
        add: (listId: string) => this.add(listId),
        done: (itemId: number) => this.run(() => removeItem(itemId)),
        askRemove: (listId: string) => { this.confirmingId = listId; this.render(); },
        cancelRemove: () => { this.confirmingId = null; this.render(); },
        remove: (listId: string) => { this.confirmingId = null; this.run(() => removeList(listId)); },
        createKey: (event: KeyboardEvent) => { if (event.key === "Enter") this.create(); },
        create: () => this.create(),
      },
    });
    this.unsubscribe = bus.on("lists:changed", () => { if (this.mounted) this.load(); });
    this.load();
  }

  unmount() {
    this.unsubscribe?.();
    super.unmount();
  }

  private async load() {
    const seq = ++this.loadSeq;
    try {
      const lists = await fetchLists();
      if (!this.mounted || seq !== this.loadSeq) return;
      this.lists = lists;
      this.bind.error = "";
    } catch {
      if (!this.mounted || seq !== this.loadSeq) return;
      this.bind.error = "No pude leer las listas.";
    }
    this.bind.loaded = true;
    this.render();
  }

  /** Reassign the whole array (bindrjs re-renders gated regions only on reassignment). A keyed loop that
   * shrinks can throw mid-rebind (DESIGN.md §7): assign inside try/catch, then check what was drawn and
   * assign once more when it disagrees. */
  private render() {
    const view = buildLists(this.lists, this.confirmingId);
    const assign = () => { try { this.bind.lists = view; this.bind.none = view.length === 0; } catch { /* corrected below */ } };
    assign();
    setTimeout(() => {
      if (!this.mounted) return;
      const drawn = document.querySelectorAll("#lists .list-item").length;
      if (drawn !== view.reduce((total, list) => total + list.items.length, 0)) assign();
    }, 60);
  }

  private async run(action: () => Promise<any>) {
    if (this.bind.busy) return;
    this.bind.busy = true;
    try {
      await action();
      this.bind.error = "";
    } catch (error: any) {
      if (this.mounted) this.bind.error = error?.message || "No se pudo guardar";
    }
    if (!this.mounted) return;
    this.bind.busy = false;
    await this.load();   // the socket mirror also refetches; this covers a hub that is not mirroring
  }

  private add(listId: string) {
    const input = document.getElementById(`list-add-${listId}`) as HTMLInputElement | null;
    const text = (input?.value || "").trim();
    const list = this.lists.find((list) => list.id === listId);
    if (!text || !list) return;
    if (input) input.value = "";
    this.run(() => addItem(list.name, text));
  }

  private create() {
    const name = document.getElementById("list-new-name") as HTMLInputElement | null;
    const typed = (name?.value || "").trim();
    if (!typed) { this.bind.error = "Ponle nombre a la lista."; return; }
    if (name) name.value = "";
    this.run(() => makeList(typed));
  }
}

export const ListsContent = new ListsContentClass();
