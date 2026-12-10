import { bus } from "../../core/bus";
import { currentUser, type SessionUser } from "../../utils/auth";
import { fetchHome, onPhone, pairPhone, unpairPhone, when, whereChip, type HomeNow } from "../../utils/home";
import type { SettingsState } from "./settings.model";

/**
 * Settings → «Tu teléfono» and the «En casa / Fuera» chip on each member's row. A member pairs their phone once, from the
 * phone itself; from then on the hub knows whether they are home by asking the phone over Wi-Fi (server/src/home/).
 */
export class PresenceServiceClass {
  private state!: SettingsState;
  private home: HomeNow | null = null;
  private off?: () => void;

  attach(state: SettingsState) {
    this.state = state;
    this.off?.();
    this.off = bus.on("home:changed", (home) => this.apply(home));
    void this.refresh();
  }

  detach() { this.off?.(); this.off = undefined; }

  async refresh() {
    try { this.apply(await fetchHome()); } catch { /* the block stays hidden */ }
  }

  /** The family rows with each member's chip. The roster is loaded by HouseholdService; both loads end here. */
  decorate(users: SessionUser[]): SessionUser[] {
    return users.map((user) => {
      const chip = whereChip(this.home?.members.find((member) => member.id === user.id));
      return { ...user, whereLabel: chip.label, whereCls: chip.cls };
    });
  }

  private apply(home: HomeNow | null) {
    this.home = home;
    const settings = this.state;
    if (!settings) return;
    settings.households = this.decorate(settings.households);
    const me = home?.members.find((member) => member.id === currentUser()?.id);
    const phone = me?.phone ?? null;
    const here = onPhone();
    settings.phoneShown = !!home;
    settings.phonePaired = !!phone;
    settings.phoneCanPair = here && (!phone || phone.repair);
    settings.phoneCount = phone ? `Vinculado${phone.label ? ` · ${phone.label}` : ""}` : "Sin vincular";
    settings.phoneHint = !phone
      ? here
        ? "Vincula este teléfono para que la casa sepa cuándo estás y cuándo saliste: le pregunta por Wi-Fi si sigue aquí, sin instalar nada. Se hace una sola vez."
        : "Abre este panel en tu teléfono, conectado al Wi-Fi de la casa, y vincúlalo desde ahí. Se hace una sola vez."
      : phone.repair
        ? "Tu teléfono lleva días sin contestar aunque la casa te ve aquí: cambió su dirección de Wi-Fi. Vuelve a vincularlo desde el teléfono."
        : `La casa sabe que estás aquí mientras tu teléfono siga en el Wi-Fi.${phone.lastAnswer ? ` Contestó por última vez: ${when(phone.lastAnswer)}.` : ""}`;
  }

  async pair() {
    if (this.state.phoneBusy) return;
    this.state.phoneBusy = true;
    this.state.phoneMsg = "";
    try {
      this.apply(await pairPhone());
      this.state.phoneMsg = /iPhone/.test(navigator.userAgent)
        ? "Listo. Una cosa más, una sola vez: en Ajustes → Wi-Fi, toca la red de la casa y deja «Dirección Wi-Fi privada» en «Fija»."
        : "Listo. La casa ya reconoce este teléfono.";
    } catch (err: any) {
      this.state.phoneMsg = err?.message || "No se pudo vincular el teléfono.";
    } finally {
      this.state.phoneBusy = false;
    }
  }

  async unpair() {
    if (this.state.phoneBusy) return;
    this.state.phoneBusy = true;
    try {
      this.apply(await unpairPhone());
      this.state.phoneMsg = "Teléfono desvinculado.";
    } catch (err: any) {
      this.state.phoneMsg = err?.message || "No se pudo desvincular el teléfono.";
    } finally {
      this.state.phoneBusy = false;
    }
  }
}

export const PresenceService = new PresenceServiceClass();
