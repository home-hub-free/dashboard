import { Component } from "../../core/component";
import { bus } from "../../core/bus";
import { NavBarItems, NavBarState } from "./nav-bar.constants";
import type { IMenuItem } from "./nav-bar.constants";
import template from "./nav-bar.html?raw";
import { storageGet, storageSet } from "../../utils/utils.service";
import { NavActions } from "../../store/actions";
import { refreshNow } from "../../utils/ws-handler";

class NavBarClass extends Component<NavBarState> {
  private activeMenuItemId: string = '';

  mount() {
    this.activeMenuItemId = storageGet('activeMenuItemId') || 'home';
    this.createBind({
      id: "nav-bar",
      template,
      bind: {
        activeMenuItemId: this.activeMenuItemId,
        activeTabId: this.activeMenuItemId,
        items: NavBarItems.filter((item) => !item.under),
        setActiveNavBarItem: (i) => this.setActiveNavBarItem(i),
        wsState: 'connected',
        refresh: () => refreshNow(),
      },
      ready: () => this.ready()
    });

    bus.on('ws:status', ({ state }) => {
      this.bind.wsState = state;
    });
  }

  ready() {
    const activeMenuItem: IMenuItem | null = NavBarItems.find((menuItem) => menuItem.id === this.activeMenuItemId) || null;
    if (activeMenuItem) {
      this.setActiveNavBarItem(activeMenuItem);
    } else {
      this.setActiveNavBarItem(NavBarItems[0]);
    }
  }

  private setActiveNavBarItem(menuItem: IMenuItem) {
    this.bind.activeMenuItemId = menuItem.id;
    this.bind.activeTabId = menuItem.under || menuItem.id;
    storageSet('activeMenuItemId', menuItem.id);
    NavActions.setMenu(menuItem.id);
    this.emitMenuChange(menuItem);
  }

  private emitMenuChange(menuItem: IMenuItem) {
    bus.emit('menu:change', {
      menuId: menuItem.id,
      menuName: menuItem.name,
      tabs: menuItem.tabs || []
    });
  }

  /** Open a screen by id from inside the app (the «Más» screen's rows). */
  go(menuId: string) {
    const item = NavBarItems.find((menuItem) => menuItem.id === menuId);
    if (item) this.setActiveNavBarItem(item);
  }

  getActiveMenuItem(): IMenuItem | null {
    return NavBarItems.find((item) => item.id === this.bind.activeMenuItemId) || null;
  }
}

export const NavBar = new NavBarClass();
