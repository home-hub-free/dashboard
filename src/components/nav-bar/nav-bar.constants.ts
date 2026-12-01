import { Tab } from "../tabs/tabs.model";

export interface NavBarState {
  activeMenuItemId: string;
  /** The bar tab that is lit: the active screen's own tab, or the tab it lives under. */
  activeTabId: string;
  items: IMenuItem[];
  setActiveNavBarItem: (menuItem: IMenuItem) => void;
  wsState: 'connected' | 'disconnected' | 'syncing';
  refresh: () => void;
}

export interface IMenuItem {
  id: string;
  icon: string;
  name: string;
  tabs?: Tab[];
  expanded: boolean;
  activeTabIndex: number;
  /** Not a tab of its own: reached from this tab's screen (Listas, Rutinas and Ajustes live under «Más»). */
  under?: string;
  /** Shown to the house's owner only (the hub says who that is: `owner` on the signed-in user). */
  ownerOnly?: boolean;
}

/** The screens this person may open. */
export function allowedItems(owner: boolean): IMenuItem[] {
  return NavBarItems.filter((item) => !item.ownerOnly || owner);
}

// Top-level destinations. Each is a single glanceable view — no sub-tabs. Order is
// the daily-use priority: control → plan → (the owner's harness) → administer.
export const NavBarItems: IMenuItem[] = [
  {
    // Home is a single glanceable dashboard — devices and sensors live together,
    // so the most common action (a light toggle) is one tap away.
    id: "home",
    icon: "home-simple-door",
    name: "Casa",
    expanded: true,
    activeTabIndex: -1,
    tabs: [],
  },
  {
    id: "automations",
    under: "more",
    icon: "timer",
    name: "Rutinas",
    expanded: false,
    activeTabIndex: -1,
    tabs: [],
  },
  {
    // The household calendar (LOCAL_AGENDA): events + reminders on the hub, spoken by satellites.
    id: "agenda",
    icon: "calendar",
    name: "Agenda",
    expanded: false,
    activeTabIndex: -1,
    tabs: [],
  },
  {
    // The household's lists (súper, mandado, pendientes): the same ones Catalina writes by voice or chat.
    id: "lists",
    under: "more",
    icon: "list",
    name: "Listas",
    expanded: false,
    activeTabIndex: -1,
    tabs: [],
  },
  {
    // The agent harness: Gemma with tools that read and change the house and this machine (repo `harness/`).
    // The owner's only: nobody else sees the tab, and the hub refuses everyone else anyway.
    id: "harness",
    ownerOnly: true,
    icon: "terminal",
    name: "Gemma",
    expanded: false,
    activeTabIndex: -1,
    tabs: [],
  },
  {
    // Account + household administration (relocated out of Assistant).
    id: "settings",
    under: "more",
    icon: "settings",
    name: "Ajustes",
    expanded: false,
    activeTabIndex: -1,
    tabs: [],
  },
  {
    // Set-up screens (Rutinas, Ajustes) are reached from here: the bar keeps the
    // three things a person opens daily, plus this door to the rest.
    id: "more",
    icon: "menu",
    name: "Más",
    expanded: false,
    activeTabIndex: -1,
    tabs: [],
  },
];

