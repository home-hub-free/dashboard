import { Component } from "../../core/component";
import { NavBar } from "../../components/nav-bar/nav-bar";
import { authHeaders, currentUser } from "../../utils/auth";
import { server } from "../../utils/server-handler";
import template from "./more.html?raw";

type Page = { name: string; say: string; icon: string; url: string; halts?: "listen" | "senses" };
type MoreState = { go: (menuId: string) => void; owner: boolean; pages: Page[] };

// The owner's pages are served by the services themselves on the box (plain http, each with its own access; none is
// behind nginx), so a link names the box and the service's port.
const BOX = (import.meta as any).env?.VITE_BOX_URL || "http://192.168.1.232";
const PAGES: Page[] = [
  { name: "Memoria", say: "Lo que la casa guarda de la familia: cada dato, de qué tipo es y de dónde salió.", icon: "iconoir-brain", url: `${BOX}:8144/memory.html` },
  { name: "Lo que la casa oye", say: "Lo que se oyó en los cuartos, lo que dijo la casa y lo que estuvo por decir.", icon: "iconoir-voice", url: `${BOX}:8144/listen.html`, halts: "listen" },
  { name: "Lo que la casa piensa", say: "Lo que pasa en casa visto por la casa, y lo que le llamó la atención. Nada de esto actúa.", icon: "iconoir-activity", url: `${BOX}:8142/`, halts: "senses" },
  { name: "Taller de Claudio", say: "Los trabajos que la casa le pasó a Claudio y lo que espera tu sí.", icon: "iconoir-tools", url: `${BOX}:8144/eng.html` },
  { name: "Servicios", say: "Lo que corre en la caja: cómo está cada servicio, sus registros, reiniciarlo o publicar un cambio.", icon: "iconoir-server", url: `${BOX}:8200/` },
  { name: "Node-RED", say: "Los flujos por donde pasa la voz y lo que la casa anuncia.", icon: "iconoir-git-fork", url: `${BOX}:1880/` },
];
/** What a page says while dev mode holds the part it shows (scripts/dev-mode `halt()`, read through the harness's
 * `/devmode`, the owner's alone): it is paused on purpose, not broken. */
const HELD: Record<string, string> = {
  listen: "En pausa por el modo desarrollo: la casa no habla por su cuenta; «Catalina…» sí funciona. Vuelve al apagarlo.",
  senses: "Detenido por el modo desarrollo: esta página no abre hasta que se apague.",
};

/** «Más» — the door to the lists and the set-up screens (Listas, Rutinas, Ajustes). They keep their own
 * views; this screen only routes to them, and the bar keeps «Más» lit while one is open. The owner (the hub's
 * `owner` on the signed-in user) also sees «Avanzado»: links to the pages the services serve for him. */
class MoreContentClass extends Component<MoreState> {
  mount() {
    this.createBind({
      id: "more",
      template,
      bind: { go: (menuId: string) => NavBar.go(menuId), owner: !!currentUser()?.owner, pages: PAGES },
    });
    if (currentUser()?.owner) this.devMode();
  }

  /** While dev mode holds a part, its page's line says so. Nothing is shown when the harness cannot be asked. */
  private async devMode() {
    try {
      const r = await fetch(server + "harness/devmode", { headers: authHeaders() });
      const held = r.ok ? (await r.json()).halted : null;
      if (!held || !this.mounted) return;
      this.bind.pages = PAGES.map((p) => (p.halts && held[p.halts] ? { ...p, say: HELD[p.halts] } : p));
    } catch { /* the page lines stay as they are */ }
  }
}

export const MoreContent = new MoreContentClass();
