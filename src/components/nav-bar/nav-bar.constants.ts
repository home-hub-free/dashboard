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
  /** Not a tab of its own: reached from this tab's screen (Listas, Rutinas, Ajustes and Perfiles live under «Más»). */
  under?: string;
}

// Top-level destinations. Each is a single glanceable view — no sub-tabs. Order is
// the daily-use priority: control → plan → talk to the house → administer.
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
    // Catalina, typed to: the house's brain (repo `harness/`), the same one the satellites hear. Every member has
    // their own conversations here.
    id: "harness",
    icon: "chat-bubble",
    name: "Catalina",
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
    // How each member prefers to deal with Catalina, as the house has noted it (nlu/profiles.py): to look at.
    id: "profiles",
    under: "more",
    icon: "user-love",
    name: "Perfiles",
    expanded: false,
    activeTabIndex: -1,
    tabs: [],
  },
  {
    // What repeats in the house, found by the night job (docs/plans/PATTERNS.md): the owner's alone, reached from «Más».
    id: "patterns",
    under: "more",
    icon: "graph-up",
    name: "Patrones",
    expanded: false,
    activeTabIndex: -1,
    tabs: [],
  },
  {
    // How each battery board lives on its sun (the hub's /battery-report): the owner's alone, reached from «Más».
    id: "batteries",
    under: "more",
    icon: "battery-50",
    name: "Baterías",
    expanded: false,
    activeTabIndex: -1,
    tabs: [],
  },
  {
    // Who is home and how each paired phone answered (the hub's /home and /home/record): the owner's alone, reached from «Más».
    id: "presence",
    under: "more",
    icon: "home-user",
    name: "Presencia",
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

