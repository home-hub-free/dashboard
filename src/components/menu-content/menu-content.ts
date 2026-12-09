import { Bind, DataChanges } from "bindrjs";
import template from "./menu-content.html?raw";
import { HarnessContent } from "../../views/harness/harness";
import { NavBar } from "../nav-bar/nav-bar";
import { AutomationsContent } from "../../views/automations/automations";
import { HomeContent } from "../../views/home/home";
import { SettingsContent } from "../../views/settings/settings";
import { AgendaContent } from "../../views/agenda/agenda";
import { MoreContent } from "../../views/more/more";
import { ListsContent } from "../../views/lists/lists";
import { ProfilesContent } from "../../views/profiles/profiles";
import { PatternsContent } from "../../views/patterns/patterns";
import { BatteriesContent } from "../../views/batteries/batteries";
import { PresenceContent } from "../../views/presence/presence";
import { MenuContentState } from "./menu-content.model";


class TabContentClass {

  bind!: MenuContentState;
  private activeView?: typeof HomeContent | typeof AutomationsContent | typeof HarnessContent | typeof SettingsContent | typeof AgendaContent | typeof MoreContent | typeof ListsContent;
  private initQueued = false;

  constructor() {}

  /** Coalesce the synchronous burst of init requests one navigation produces
   * (menu:change → tabs assignment → activeTabId assignment) into
   * ONE re-init per microtask. */
  initView() {
    if (this.initQueued) return;
    this.initQueued = true;
    queueMicrotask(() => {
      this.initQueued = false;
      this.doInitView();
    });
  }

  private doInitView() {
    const { bind } = new Bind<MenuContentState>({
      id: "tab-content",
      template,
      bind: {
        activeMenuItemId: NavBar.bind.activeMenuItemId,
      },
      ready: () => {
        this.switchMenuView();
      },
      onChange: (changes: DataChanges) => {
        switch (<keyof MenuContentState>changes.property) {
          case 'activeMenuItemId':
            this.switchMenuView();
        }
      }
    });

    this.bind = bind as any;
  }

  private switchMenuView() {
    this.activeView?.unmount();
    const view = this.getTabContentView();
    if (view) {
      this.activeView = view;
      view.mount();
    }
  }

  getTabContentView() {
    switch (this.bind.activeMenuItemId) {
      case 'home':
        return HomeContent;
      case 'automations':
        return AutomationsContent;
      case 'agenda':
        return AgendaContent;
      case 'harness':
        return HarnessContent;
      case 'settings':
        return SettingsContent;
      case 'more':
        return MoreContent;
      case 'lists':
        return ListsContent;
      case 'profiles':
        return ProfilesContent;
      case 'patterns':
        return PatternsContent;
      case 'batteries':
        return BatteriesContent;
      case 'presence':
        return PresenceContent;
    }

    return null;
  }
}

export const TabContent = new TabContentClass();
