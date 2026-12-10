import { showToaster } from "../../components/popup-message/popup-message";
import {
  createHouseGuest,
  deleteHouseGuest,
  listHouseGuests,
  removeGuestRelation,
  setGuestRelation,
  updateHouseGuest,
  type HouseGuest,
  type Treatment,
} from "../../utils/guests";
import type { SettingsState } from "./settings.model";

/**
 * Settings → Household → Guests. Drives the guest registry half of the settings bind
 * (mirrors HouseholdService's attach() shape): the roster of non-member people the house
 * may address, each with a relationship per member and a tú/usted treatment. Everything
 * here is also sayable to the house ("Lupita es mi mamá", "a Lupita háblale de usted",
 * "olvida a Lupita"); both surfaces write the same hub rows.
 */
export class GuestsServiceClass {
  private state!: SettingsState;

  attach(state: SettingsState) {
    this.state = state;
    void this.refresh();
  }

  async refresh() {
    try {
      this.state.guests = await listHouseGuests();
      this.state.guestsError = "";
    } catch (err: any) {
      this.state.guestsError = err?.message || "No se pudieron cargar los invitados";
    } finally {
      this.state.guestsLoading = false;
    }
  }

  async add() {
    const name = (this.state.guestNewName || "").trim();
    if (!name) {
      this.state.guestsError = "Falta el nombre";
      return;
    }
    // The select's first option is what the browser shows when nothing was picked.
    const memberId = this.state.guestNewMember || this.state.households[0]?.id || "";
    const relation = (this.state.guestNewRelation || "").trim();
    try {
      await createHouseGuest({
        name,
        treatment: this.state.guestNewTreatment,
        relations: memberId && relation ? [{ memberId, relation }] : [],
      });
      this.state.guestNewName = "";
      this.state.guestNewRelation = "";
      this.state.guestNewTreatment = "";
      this.state.guestsError = "";
      await this.refresh();
      showToaster({ from: "bottom", message: "Invitado agregado", timer: 1800 });
    } catch (err: any) {
      this.state.guestsError = err?.message || "No se pudo agregar al invitado";
    }
  }

  async remove(id: string) {
    try {
      await deleteHouseGuest(id);
      if (this.state.guestEditId === id) this.state.guestEditId = "";
      await this.refresh();
    } catch (err: any) {
      this.state.guestsError = err?.message || "No se pudo olvidar al invitado";
    }
  }

  async setTreatment(id: string, treatment: Treatment) {
    try {
      const guest = await updateHouseGuest(id, { treatment });
      this.replace(guest);
    } catch (err: any) {
      this.state.guestsError = err?.message || "No se pudo guardar el cambio";
    }
  }

  /** Open / close the per-guest "add relationship" row (one open at a time). */
  toggleEdit(id: string) {
    const opening = this.state.guestEditId !== id;
    this.state.guestEditId = opening ? id : "";
    const chosen = opening ? this.firstMemberWithout(id) : "";
    this.state.guestRelMember = chosen;
    // bindrjs can't drive :selected — order the chosen member first so the browser picks it.
    this.state.guestRelOptions = opening
      ? [...this.state.households.filter((user) => user.id === chosen), ...this.state.households.filter((user) => user.id !== chosen)]
      : [];
    this.state.guestRelText = "";
  }

  async saveRelation(id: string) {
    const memberId = this.state.guestRelMember || "";
    const relation = (this.state.guestRelText || "").trim();
    if (!memberId || !relation) {
      this.state.guestsError = "Elige un integrante y escribe qué es el invitado de esa persona";
      return;
    }
    try {
      const guest = await setGuestRelation(id, memberId, relation);
      this.replace(guest);
      this.state.guestEditId = "";
      this.state.guestRelText = "";
      this.state.guestsError = "";
    } catch (err: any) {
      this.state.guestsError = err?.message || "No se pudo guardar el parentesco";
    }
  }

  async dropRelation(id: string, memberId: string) {
    try {
      const guest = await removeGuestRelation(id, memberId);
      this.replace(guest);
    } catch (err: any) {
      this.state.guestsError = err?.message || "No se pudo quitar el parentesco";
    }
  }

  private replace(guest: HouseGuest) {
    this.state.guests = this.state.guests.map((other) => (other.id === guest.id ? guest : other));
  }

  private firstMemberWithout(guestId: string): string {
    const guest = this.state.guests.find((other) => other.id === guestId);
    const taken = new Set((guest?.relations ?? []).map((guestRelation) => guestRelation.memberId));
    const free = this.state.households.find((user) => !taken.has(user.id));
    return (free ?? this.state.households[0])?.id ?? "";
  }
}

export const GuestsService = new GuestsServiceClass();
