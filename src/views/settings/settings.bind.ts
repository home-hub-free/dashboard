/** The Settings bind, card by card: each card's starting values and the template's handlers for it. */
import { currentUser } from "../../utils/auth";
import type { Treatment } from "../../utils/guests";
import { GuestsService } from "./guests.service";
import type { HouseholdServiceClass } from "./household.service";
import { PresenceService } from "./presence.service";
import type {
  FaceIdState,
  FamilyState,
  GuestsState,
  PasswordState,
  PeopleState,
  ReviewCardState,
  ReviewRunState,
  VoiceIdState,
  ZoomState,
} from "./settings.model";

export function familyBind(household: HouseholdServiceClass): FamilyState {
  return {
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
    addHousehold: () => household.add(),
    removeHousehold: (id: string) => household.remove(id),
    signOut: () => household.signOut(),
  };
}

export function guestsBind(): GuestsState {
  return {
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
  };
}

export function passwordBind(household: HouseholdServiceClass): PasswordState {
  return {
    pwCurrent: "",
    pwNew: "",
    pwError: "",
    changeOwnPassword: () => household.changeOwnPassword(),
  };
}

export function voiceIdBind({ voice }: HouseholdServiceClass): VoiceIdState {
  return {
    voiceIdEnabled: false,
    voiceSamples: -1, // still checking — resolved by the voice enrollment's refreshSamples
    enrollActive: false,
    enrollPhase: "ready",
    enrollStep: 0,
    enrollTotal: 0,
    enrollAsk: "",
    enrollReply: "",
    enrollHint: "",
    enrollMsg: "",
    startVoiceEnroll: () => voice.start(),
    recordVoiceLine: () => voice.recordLine(),
    cancelVoiceEnroll: () => voice.cancel(),
    forgetVoice: () => voice.forget(),
  };
}

export function faceIdBind({ face }: HouseholdServiceClass): FaceIdState {
  return {
    faceIdEnabled: false,
    faceSamples: -1, // still checking — resolved by the face enrollment's refreshSamples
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
    startFaceEnroll: () => face.start(),
    captureFacePose: () => face.capturePose(),
    cancelFaceEnroll: () => face.cancel(),
    forgetFace: () => face.forget(),
  };
}

export function peopleBind({ people, zoom }: HouseholdServiceClass): PeopleState {
  return {
    peopleEnabled: false,
    people: [],
    namedGuests: [],
    peopleMsg: "",
    forgetPerson: (id: string) => people.forgetPerson(id),

    // Recognized-face audit + thresholds (service-driven).
    clustersOpenFor: "",
    clustersBusy: false,
    memberClusters: [],
    toggleClusters: (userId: string) => people.toggleClusters(userId),
    detachClusterAction: (guestId: string) => people.detachCluster(guestId),
    // Photo archive ("re-do the soup") — delete polluted photos, rebuild the profile.
    photosOpenFor: "",
    photosBusy: false,
    memberCaptures: [],
    capturesTotal: 0,
    rebuildArmed: false,
    rebuildBusy: false,
    togglePhotos: (userId: string) => people.togglePhotos(userId),
    deleteCaptureAction: (id: number) => people.deleteCapture(id),
    rebuildProfile: (userId: string) => people.rebuildProfile(userId),
    openCaptureFace: (cap) => zoom.openCapture(cap),

    thresholds: [],
    saveThreshold: (key: string, value: string) => people.saveThreshold(key, value),
    resetThreshold: (key: string) => people.resetThreshold(key),
    openClusterFace: (cluster) => zoom.openCluster(cluster),
  };
}

/** Face review — the "Is this you?" card stack (service-driven): the queue's counts and the card on show. */
export function reviewCardBind(): ReviewCardState {
  return {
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
  };
}

export function reviewRunBind({ review }: HouseholdServiceClass): ReviewRunState {
  return {
    reviewLast: "",
    reviewLastUndoable: false,
    reviewUndo: () => review.undo(),
    reviewBusy: false,
    reviewMsg: "",
    cleanPhase: "",
    cleanScanned: 0,
    cleanTotal: 0,
    cleanDiscard: 0,
    cleanKept: 0,
    cleanMsg: "",
    reviewCleanup: () => review.cleanup.scan(),
    reviewCleanupApply: () => review.cleanup.apply(),
    reviewCleanupCancel: () => review.cleanup.cancel(),
    openReview: () => review.open(),
    closeReview: () => review.close(),
    reviewMe: () => review.answer("me"),
    reviewYes: () => review.answer("yes"),
    reviewNo: () => review.answer("no"),
    reviewSkip: () => review.answer("skip"),
    reviewDiscard: () => review.answer("discard"),
    reviewAssign: (id: string) => { if (id) review.answer("assign", id); },
    reviewNameGuest: (name: string) => review.answer("nameguest", name),
  };
}

/** Face lightbox. Tapping a gallery face opens its captured crop full-size; primitives
 * only, reassigned so the :if region re-renders. The backdrop / close button call
 * closeFace; stopZoom keeps a click on the image itself from bubbling up to the
 * backdrop and closing it. */
export function zoomBind({ zoom }: HouseholdServiceClass): ZoomState {
  return {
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
    zoomPrev: () => zoom.prev(),
    zoomNext: () => zoom.next(),
    zoomDetach: () => zoom.detach(),
    zoomDeleteCapture: () => zoom.deleteCapture(),
    openFace: (person) => zoom.openPerson(person),
    closeFace: () => zoom.close(),
    stopZoom: (event: Event) => event.stopPropagation(),
  };
}
