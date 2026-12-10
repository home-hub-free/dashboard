import { Component } from "../../core/component";
import template from "./settings.html?raw";
import { SettingsState } from "./settings.model";
import { HouseholdService, HouseholdServiceClass } from "./household.service";
import { GuestsService } from "./guests.service";
import { PresenceService } from "./presence.service";
import { store } from "../../store/store";
import {
  faceIdBind,
  familyBind,
  guestsBind,
  passwordBind,
  peopleBind,
  reviewCardBind,
  reviewRunBind,
  voiceIdBind,
  zoomBind,
} from "./settings.bind";
import { buildRooms, roomsBind } from "./settings.rooms";

/**
 * Settings — household + account administration, relocated out of the Assistant
 * tab. The services drive whatever bind they are attached to, so this is only
 * the mount: the bind's initial props, card by card, and the services' attach.
 */
class SettingsContentClass extends Component<SettingsState> {
  householdService: HouseholdServiceClass;
  private unsubscribeRooms: (() => void)[] = [];

  constructor(householdService: HouseholdServiceClass) {
    super();
    this.householdService = householdService;
  }

  mount() {
    const household = this.householdService;
    this.createBind({
      id: "settings",
      template,
      bind: {
        ...roomsBind(this),
        ...familyBind(household),
        ...guestsBind(),
        ...passwordBind(household),
        ...voiceIdBind(household),
        ...faceIdBind(household),
        ...peopleBind(household),
        ...reviewCardBind(),
        ...reviewRunBind(household),
        ...zoomBind(household),
      },
    });

    this.householdService.attach(this.bind);
    GuestsService.attach(this.bind);
    PresenceService.attach(this.bind);

    const refresh = () => {
      if (this.mounted) this.bind.rooms = buildRooms();
    };
    this.unsubscribeRooms = [
      store.subscribe("zones", refresh),
      store.subscribe("devices", refresh),
      store.subscribe("sensors", refresh),
    ];
  }

  // Tab switches swap the container's id out from under us without any close
  // handler running, so anything the service put OUTSIDE its bind (document-level
  // gesture listeners, the nav-hiding body class, live mic/camera sessions) must
  // be released here or it outlives the view — the leaked keydown handler even
  // kept answering arrow keys with real promote/reject POSTs.
  unmount() {
    this.unsubscribeRooms.forEach((unsubscribe) => unsubscribe());
    this.unsubscribeRooms = [];
    PresenceService.detach();
    this.householdService.detach();
    super.unmount();
  }
}

export const SettingsContent = new SettingsContentClass(HouseholdService);
