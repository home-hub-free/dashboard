import { Component } from "../../core/component";
import template from "./settings.html?raw";
import { SettingsState } from "./settings.model";
import { HouseholdService, HouseholdServiceClass, timesSeen } from "./household.service";
import { GuestsService } from "./guests.service";
import { PresenceService } from "./presence.service";
import type { Treatment } from "../../utils/guests";
import { currentUser } from "../../utils/auth";
import type { Person } from "../../utils/server-handler";
import { store } from "../../store/store";
import { addZone, removeZone } from "../../utils/zones.service";
import { setZones } from "../../utils/server-handler";
import { showToaster } from "../../components/popup-message/popup-message";
import type { RoomRow } from "./settings.model";

/** Build the Rooms card rows from the registry + what's assigned to each zone.
 * Registry order is the Home board's room order, so the arrows here reorder Home. */
function buildRooms(): RoomRow[] {
  const zones: string[] = store.get("zones") || [];
  const devices = store.get("devices") || [];
  const sensors = store.get("sensors") || [];
  return zones.map((name, index) => {
    const deviceCount = devices.filter((node: any) => (node.zone || "").trim() === name).length;
    const sensorCount = sensors.filter((node: any) => (node.zone || "").trim() === name).length;
    const parts: string[] = [];
    if (deviceCount) parts.push(`${deviceCount} dispositivo${deviceCount === 1 ? "" : "s"}`);
    if (sensorCount) parts.push(`${sensorCount} sensor${sensorCount === 1 ? "" : "es"}`);
    return { name, label: name.charAt(0).toUpperCase() + name.slice(1), summary: parts.join(" · ") || "vacío", first: index === 0, last: index === zones.length - 1 };
  });
}

/**
 * Settings — household + account administration, relocated out of the Assistant
 * tab. Reuses HouseholdService verbatim (it just drives whatever bind it's
 * attached to), so the only new code is the mount + the bind's initial props.
 */
class SettingsContentClass extends Component<SettingsState> {
  householdService: HouseholdServiceClass;
  private unsubscribeRooms: (() => void)[] = [];

  constructor(householdService: HouseholdServiceClass) {
    super();
    this.householdService = householdService;
  }

  mount() {
    this.createBind({
      id: "settings",
      template,
      bind: {
        rooms: buildRooms(),
        newRoomName: "",
        addRoom: () => this.addRoom(),
        roomAsk: "",
        askRemoveRoom: (name: string) => { this.bind.roomAsk = name; },
        removeRoom: (name: string) => { this.bind.roomAsk = ""; this.removeRoom(name); },
        moveRoom: (name: string, dir: number) => this.moveRoom(name, dir),

        signedInName: currentUser()?.displayName || "",
        meId: "",
        phoneShown: false,
        phonePaired: false,
        phoneCanPair: false,
        phoneCount: "",
        phoneHint: "",
        phoneMsg: "",
        phoneBusy: false,
        pairPhone: () => PresenceService.pair(),
        unpairPhone: () => PresenceService.unpair(),
        households: [],
        householdsLoading: true,
        householdError: "",
        newUsername: "",
        newDisplayName: "",
        newPassword: "",
        addHousehold: () => this.householdService.add(),
        removeHousehold: (id: string) => this.householdService.remove(id),
        signOut: () => this.householdService.signOut(),

        guests: [],
        guestsLoading: true,
        guestsError: "",
        guestNewName: "",
        guestNewMember: "", // "" = the first member in the select (the browser's default)
        guestNewRelation: "",
        guestNewTreatment: "" as Treatment,
        guestEditId: "",
        guestRelMember: "",
        guestRelOptions: [],
        guestRelText: "",
        addGuest: () => GuestsService.add(),
        removeGuest: (id: string) => GuestsService.remove(id),
        setGuestTreatment: (id: string, treatment: Treatment) => GuestsService.setTreatment(id, treatment),
        toggleGuestEdit: (id: string) => GuestsService.toggleEdit(id),
        saveGuestRelation: (id: string) => GuestsService.saveRelation(id),
        dropGuestRelation: (id: string, memberId: string) => GuestsService.dropRelation(id, memberId),

        pwCurrent: "",
        pwNew: "",
        pwError: "",
        changeOwnPassword: () => this.householdService.changeOwnPassword(),

        voiceIdEnabled: false,
        voiceSamples: -1, // still checking — resolved by refreshVoiceSamples

        enrollActive: false,
        enrollPhase: "ready",
        enrollStep: 0,
        enrollTotal: 0,
        enrollAsk: "",
        enrollReply: "",
        enrollHint: "",
        enrollMsg: "",
        startVoiceEnroll: () => this.householdService.startVoiceEnroll(),
        recordVoiceLine: () => this.householdService.recordVoiceLine(),
        cancelVoiceEnroll: () => this.householdService.cancelVoiceEnroll(),
        forgetVoice: () => this.householdService.forgetVoice(),

        faceIdEnabled: false,
        faceSamples: -1, // still checking — resolved by refreshFaceSamples

        faceActive: false,
        facePhase: "preview",
        faceStep: 0,
        faceTotal: 0,
        facePose: "",
        facePoseHint: "",
        faceHint: "",
        faceReady: false,
        faceCount: 0,
        faceAuto: false,
        faceMsg: "",
        startFaceEnroll: () => this.householdService.startFaceEnroll(),
        captureFacePose: () => this.householdService.captureFacePose(),
        cancelFaceEnroll: () => this.householdService.cancelFaceEnroll(),
        forgetFace: () => this.householdService.forgetFace(),

        peopleEnabled: false,
        people: [],
        namedGuests: [],
        peopleMsg: "",
        forgetPerson: (id: string) => this.householdService.forgetPerson(id),

        // Recognized-face audit + thresholds (service-driven).
        clustersOpenFor: "",
        clustersBusy: false,
        memberClusters: [],
        toggleClusters: (userId: string) => this.householdService.toggleClusters(userId),
        detachClusterAction: (guestId: string) => this.householdService.detachClusterAction(guestId),
        // Photo archive ("re-do the soup") — delete polluted photos, rebuild the profile.
        photosOpenFor: "",
        photosBusy: false,
        memberCaptures: [],
        capturesTotal: 0,
        rebuildArmed: false,
        rebuildBusy: false,
        togglePhotos: (userId: string) => this.householdService.togglePhotos(userId),
        deleteCaptureAction: (id: number) => this.householdService.deleteCaptureAction(id),
        rebuildProfile: (userId: string) => this.householdService.rebuildProfile(userId),
        openCaptureFace: (cap) => this.householdService.openCaptureFace(cap),

        thresholds: [],
        saveThreshold: (key: string, value: string) => this.householdService.saveThreshold(key, value),
        resetThreshold: (key: string) => this.householdService.resetThreshold(key),
        openClusterFace: (cluster) => this.householdService.openClusterFace(cluster),

        // Face review — the "Is this you?" card stack (service-driven).
        reviewCount: 0,
        reviewOthers: 0,
        reviewHealed: 0,
        reviewOpen: false,
        reviewIndex: 0,
        reviewTotal: 0,
        reviewHasCard: false,
        reviewThumbUrl: "",
        reviewLabel: "",
        reviewSightings: 0,
        reviewScore: 0,
        reviewHasFaceBox: false,
        reviewNoFace: false,
        reviewIsPhoto: false,
        reviewTier: "",
        reviewSuggestKind: "",
        reviewSuggestName: "",
        reviewSuggestIsMe: false,
        reviewMeShown: false,
        reviewM2Id: "",
        reviewM2Label: "",
        reviewM3Id: "",
        reviewM3Label: "",
        reviewGuestId: "",
        reviewGuestLabel: "",
        reviewLikelyId: "",
        reviewLikelyScore: 0,
        reviewLast: "",
        reviewLastUndoable: false,
        reviewUndo: () => this.householdService.reviewUndo(),
        reviewBusy: false,
        reviewMsg: "",
        cleanPhase: "",
        cleanScanned: 0,
        cleanTotal: 0,
        cleanDiscard: 0,
        cleanKept: 0,
        cleanMsg: "",
        reviewCleanup: () => this.householdService.reviewCleanup(),
        reviewCleanupApply: () => this.householdService.reviewCleanupApply(),
        reviewCleanupCancel: () => this.householdService.reviewCleanupCancel(),
        openReview: () => this.householdService.openReview(),
        closeReview: () => this.householdService.closeReview(),
        reviewMe: () => this.householdService.reviewMe(),
        reviewYes: () => this.householdService.reviewYes(),
        reviewNo: () => this.householdService.reviewNo(),
        reviewSkip: () => this.householdService.reviewSkip(),
        reviewDiscard: () => this.householdService.reviewDiscard(),
        reviewAssign: (id: string) => this.householdService.reviewAssign(id),
        reviewNameGuest: (name: string) => this.householdService.reviewNameGuest(name),

        // Face lightbox — pure view state (no service). Tapping a gallery face opens
        // its captured crop full-size; primitives only, reassigned so the :if region
        // re-renders. The backdrop / close button call closeFace; stopZoom keeps a
        // click on the image itself from bubbling up to the backdrop and closing it.
        zoomOpen: false,
        zoomUrl: "",
        zoomLabel: "",
        zoomSub: "",
        zoomFaceBox: null,
        zoomIndex: 0,
        zoomCount: 1,
        zoomHasPrev: false,
        zoomHasNext: false,
        zoomGuestId: "",
        zoomCaptureId: 0,
        zoomPrev: () => this.householdService.zoomPrev(),
        zoomNext: () => this.householdService.zoomNext(),
        zoomDetach: () => this.householdService.zoomDetach(),
        zoomDeleteCapture: () => this.householdService.zoomDeleteCapture(),
        openFace: (person: Person) => {
          if (!person?.thumbUrl) return; // nothing captured yet → no-op
          this.householdService.closeZoom(); // drop any prior collection listeners
          this.bind.zoomUrl = person.thumbUrl;
          this.bind.zoomLabel = person.name || person.label;
          this.bind.zoomSub =
            person.class === "guest"
              ? `Invitado · ${timesSeen(person.sightings ?? 0)}`
              : "Integrante de la familia";
          this.bind.zoomFaceBox = null; // roster faces carry no per-face box → no ring
          this.bind.zoomCount = 1; // single image → no nav arrows
          this.bind.zoomHasPrev = false;
          this.bind.zoomHasNext = false;
          this.bind.zoomGuestId = ""; // roster face → no detach CTA
          this.bind.zoomOpen = true;
          document.body.classList.add("face-viewer-open"); // hide nav under the viewer
        },
        closeFace: () => this.householdService.closeZoom(),
        stopZoom: (event: Event) => event.stopPropagation(),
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

  // ── Rooms (zone registry) ────────────────────────────────────────────────────

  private async addRoom() {
    const name = (this.bind.newRoomName || "").trim();
    if (!name) return;
    try {
      await addZone(name);
      this.bind.newRoomName = "";
      const input = document.getElementById("set-room-new") as HTMLInputElement | null;
      if (input) input.value = "";
    } catch {
      showToaster({ from: "bottom", message: "No se pudo agregar el cuarto", timer: 2500 });
    }
  }

  /** Removes the room from the registry. Devices/sensors keep their stored zone
   * string (they show under that name until re-assigned) — nothing is deleted. */
  private async removeRoom(name: string) {
    try {
      await removeZone(name);
    } catch {
      showToaster({ from: "bottom", message: "No se pudo quitar el cuarto", timer: 2500 });
    }
  }

  private async moveRoom(name: string, dir: number) {
    const zones: string[] = [...(store.get("zones") || [])];
    const index = zones.indexOf(name);
    const inner = index + dir;
    if (index === -1 || inner < 0 || inner >= zones.length) return;
    [zones[index], zones[inner]] = [zones[inner], zones[index]];
    try {
      const next = await setZones(zones);
      store.set("zones", next);
    } catch {
      showToaster({ from: "bottom", message: "No se pudo cambiar el orden de los cuartos", timer: 2500 });
    }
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
