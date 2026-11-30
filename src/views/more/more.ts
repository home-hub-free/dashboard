import { Component } from "../../core/component";
import { NavBar } from "../../components/nav-bar/nav-bar";
import template from "./more.html?raw";

type MoreState = { go: (menuId: string) => void };

/** «Más» — the door to the lists and the set-up screens (Listas, Rutinas, Ajustes). They keep their own
 * views; this screen only routes to them, and the bar keeps «Más» lit while one is open. */
class MoreContentClass extends Component<MoreState> {
  mount() {
    this.createBind({
      id: "more",
      template,
      bind: { go: (menuId: string) => NavBar.go(menuId) },
    });
  }
}

export const MoreContent = new MoreContentClass();
