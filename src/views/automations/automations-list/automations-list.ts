import { Component } from "../../../core/component";
import { plainData } from "../../../core/plain-data";
import { store } from "../../../store/store";
import template from './automations-list.html?raw';
import { deleteEffect, setEffectEnabled } from "../../../utils/server/effects";
import { getGlobalPosition } from "../../../utils/utils.service";
import { showToaster } from "../../../components/popup-message/popup-message";
import { Effect } from "../automations.model";
import { emptyCreateAutomationState } from "./create-automation.targets";
import { AutomationsListTabService, AutomationsListTabServiceClass } from "./automations-list.service";
import { reloadAfter } from "./automations-list.save";
import { canEdit, openBuilder, openEffectEditor } from "./automations-list.sheets";
import { Device } from "../../home/devices/devices.model";
import { Sensor } from "../../home/sensors/sensors.model";
import { AutomationsListTabState, EffectsGroup } from "./automations-list.model";

/** Group heading for rules whose target device has no room (COPY.md glossary). */
const NO_ROOM = 'Sin cuarto';

class AutomationsListClass extends Component<AutomationsListTabState> {
  automationsListTabService: AutomationsListTabServiceClass;
  private unsubscribeEffects?: () => void;
  /** Plain WORKING COPIES of the store's effects, kept OFF the bind. Binding the
   * store array directly proxified the store's canonical objects in place and
   * re-wrapped the previous mount's proxies on every remount (audit D14); the
   * sentence/editable decoration below now happens on plain objects (zero change
   * pipelines) and only the derived `groups` tree is ever bound. */
  private effects: Effect[] = [];
  /** Rule-list search (matches the sentence text, the target device, or its room). */
  private filterText = "";

  constructor(automationsListTabService: AutomationsListTabServiceClass) {
    super();
    this.automationsListTabService = automationsListTabService;
  }

  mount() {
    this.createBind({
      id: 'automations-list',
      template,
      bind: {
        groups: [],
        pendingDeleteId: null,
        total: 0,
        onFilter: (event: Event) => {
          this.filterText = (event.target as HTMLInputElement).value || "";
          this.groupEffects();
        },
        toggleEffect: this.toggleEffect.bind(this),
        editEffect: this.editEffect.bind(this),
        requestDelete: this.requestDelete.bind(this),
        cancelDelete: this.cancelDelete.bind(this),
        confirmDelete: this.confirmDelete.bind(this),
      },
    });

    this.unsubscribeEffects = store.subscribe('effects', (effects) => {
      this.effects = plainData(effects);
      this.parseEffects();
    });

    this.effects = plainData(store.get('effects'));
    this.parseEffects();
  }

  unmount() {
    this.unsubscribeEffects?.();
    super.unmount();
  }

  private parseEffects() {
    const devices: Device[] = store.get('devices') || [];
    const sensors: Sensor[] = store.get('sensors') || [];
    this.effects.forEach((effect: Effect) => {
      effect.sentence = this.automationsListTabService.parseEffectSentense({ devices, sensors }, effect);
      // Gate the per-row ✎ on "can be edited without changing anything the editor doesn't
      // show": a simple single-arm rule (focused edit sheet), or one the builder reproduces
      // exactly — several actions, an action with a time/day condition (stateFromEffect
      // proves the round-trip). A temporary one-shot rule is never edited here.
      effect.editable = canEdit(effect, devices, sensors);
    });
    this.groupEffects();
  }

  private groupEffects() {
    // Group by the primary target's ROOM (the first arm's set node). Per-device
    // cards stopped scaling — a 90-device fleet meant 90 cards; rooms match the Home
    // board's mental model and each row's sentence already names the device.
    const devices: Device[] = store.get('devices') || [];
    const zoneOrder: string[] = store.get('zones') || [];
    const needle = this.filterText.trim().toLowerCase();
    const groups: { [key: string]: EffectsGroup } = {};
    this.effects.forEach((effect: Effect) => {
      const targetId = effect.arms[0]?.set.nodeId ?? 'unknown';
      const device = devices.find((device: Device) => device.id === targetId);
      const zone = (device?.zone || '').trim() || NO_ROOM;
      if (needle) {
        const plain = (effect.sentence || '').replace(/<[^>]+>/g, '').toLowerCase();
        if (!plain.includes(needle) && !zone.toLowerCase().includes(needle) && !(device?.name || '').toLowerCase().includes(needle)) return;
      }
      if (!groups[zone]) groups[zone] = { effects: [], name: zone ? zone.charAt(0).toUpperCase() + zone.slice(1) : zone, icon: 'iconoir-home-simple-door' };
      groups[zone].effects.push(effect);
    });
    const order = (zone: string) => {
      const index = zoneOrder.indexOf(zone);
      return zone === NO_ROOM ? 1e9 : index === -1 ? 1e6 : index;
    };
    this.bind.total = this.effects.length;
    this.bind.groups = Object.keys(groups).sort((first, second) => order(first) - order(second) || first.localeCompare(second)).map((zone) => groups[zone]);
  }


  // ── Manage existing rules (EFFECTS_DYNAMIC: /set-effect-enabled, /delete-effect) ─────
  // Each rule carries its stable row `id` (get-effects-dynamic → summaries), so a row can
  // be disabled (reversible) or deleted by id, then the list re-pulls the canonical view.

  /** Reversibly flip a rule on/off. The toggle itself is confirmed as soon as it succeeds;
   *  a failed background refresh only warns (it must not read as "the toggle failed"). */
  private toggleEffect(effect: Effect) {
    if (effect.id == null) return; // a just-created rule with no id yet — a resync will fix it
    const next = effect.enabled === false; // currently off → turn on, and vice-versa
    setEffectEnabled(effect.id, next)
      .then(() => {
        showToaster({ from: 'bottom', message: next ? 'Rutina activada' : 'Rutina desactivada', timer: 1600 });
        return reloadAfter('Se actualizó', 'toggle');
      })
      .catch((err) => {
        showToaster({ from: 'bottom', message: 'No se pudo actualizar la rutina', timer: 2500 });
        console.warn('automations-list: toggle failed', err);
      });
  }

  /** First tap on the trash — arm an inline "Delete?" confirm (avoids one-tap data loss). */
  private requestDelete(effect: Effect) {
    this.bind.pendingDeleteId = effect.id ?? null;
  }

  private cancelDelete() {
    this.bind.pendingDeleteId = null;
  }

  /** Second tap — actually remove the rule. Same split as toggleEffect: the delete is
   *  confirmed once it succeeds; a refresh hiccup afterward only warns. */
  private confirmDelete(effect: Effect) {
    this.bind.pendingDeleteId = null;
    if (effect.id == null) return;
    deleteEffect(effect.id)
      .then(() => {
        showToaster({ from: 'bottom', message: 'Rutina eliminada', timer: 1800 });
        return reloadAfter('Se eliminó', 'delete');
      })
      .catch((err) => {
        showToaster({ from: 'bottom', message: 'No se pudo eliminar la rutina', timer: 2500 });
        console.warn('automations-list: delete failed', err);
      });
  }

  // The per-row ✎ (which sheet a rule opens: automations-list.sheets.ts).
  // `event` first so the loop var `effect` ends the template call — a loop var followed by a
  // comma silently fails to substitute in bindrjs (DESIGN.md §7).
  private editEffect(event: MouseEvent, effect: Effect) {
    if (effect.id == null || !effect.editable) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    const rect = getGlobalPosition(event.target as HTMLElement);
    openEffectEditor(effect, store.get('devices') || [], store.get('sensors') || [], rect);
  }

  // Public: the single "Add automation" CTA lives in the parent view header (so it sits above
  // the rule list, not buried under it) and delegates here.
  openCreateAutomation(event: MouseEvent) {
    const rect = getGlobalPosition(event.target as HTMLElement);
    openBuilder(emptyCreateAutomationState(store.get('devices') || [], store.get('sensors') || []), rect);
    event.stopImmediatePropagation();
    event.preventDefault();
  }
}
export const AutomationsList = new AutomationsListClass(AutomationsListTabService);
