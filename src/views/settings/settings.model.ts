import type { SessionUser } from "../assistant/household.service";
import type { Person, MemberCluster, FaceCapture, FaceThreshold } from "../../utils/server-handler";
import type { HouseGuest, Treatment } from "../../utils/guests";

/**
 * Settings owns everything account/household — relocated out of the Assistant
 * tab (which is for *talking to* the house, not administering it). The shape is
 * exactly what HouseholdService.attach() drives, so the service is unchanged.
 */
/** One row of the Rooms card: the zone registry entry + what lives in it. */
export type RoomRow = {
  name: string
  /** "3 devices · 2 sensors" */
  summary: string
  first: boolean
  last: boolean
}

export type SettingsState = {
  // Rooms (the shared zone registry: order here = order on the Home board).
  rooms: RoomRow[]
  newRoomName: string
  addRoom: () => void
  /** The room whose removal is waiting for a yes ("" = none). */
  roomAsk: string
  askRemoveRoom: (name: string) => void
  removeRoom: (name: string) => void
  moveRoom: (name: string, dir: number) => void

  // Signed-in member + roster, driven by HouseholdService.
  signedInName: string
  meId: string
  households: SessionUser[]
  householdsLoading: boolean // roster fetch in flight → skeleton rows, not an empty list
  householdError: string
  newUsername: string
  newDisplayName: string
  newPassword: string
  addHousehold: () => void
  removeHousehold: (id: string) => void
  signOut: () => void

  // Guests: people who are not members, with a relationship per member and a tú/usted
  // treatment, so the house can address them properly. Driven by GuestsService; the
  // same facts are sayable to the house by voice ("Lupita es mi mamá").
  guests: HouseGuest[]
  guestsLoading: boolean
  guestsError: string
  guestNewName: string
  guestNewMember: string // member id the first relationship is to ("" = none yet)
  guestNewRelation: string
  guestNewTreatment: Treatment
  guestEditId: string // guest whose "add relationship" row is open ("" = none)
  guestRelMember: string
  guestRelOptions: SessionUser[] // households with guestRelMember first (bindrjs can't drive :selected)
  guestRelText: string
  addGuest: () => void
  removeGuest: (id: string) => void
  setGuestTreatment: (id: string, t: Treatment) => void
  toggleGuestEdit: (id: string) => void
  saveGuestRelation: (id: string) => void
  dropGuestRelation: (id: string, memberId: string) => void

  // Self-service password change (signed-in member).
  pwCurrent: string
  pwNew: string
  pwError: string
  changeOwnPassword: () => void

  // Voice ID (voiceprint enrollment) for the signed-in member. Enrollment is a guided
  // mini-conversation: the user reads a request to Aura, a live waveform shows the mic
  // is hearing them, the sample is enrolled, and Aura answers back in her real voice.
  voiceIdEnabled: boolean
  voiceSamples: number // -1 = still checking (don't claim "not enrolled" yet)
  enrollActive: boolean // a guided session is open (gates the waveform/conversation card)
  enrollPhase: "ready" | "recording" | "saving" | "aura" | "done"
  enrollStep: number // 1-based index of the current line
  enrollTotal: number // number of lines in the script
  enrollAsk: string // the sentence to say to Aura right now
  enrollReply: string // Aura's spoken reply to the last line (shown after recording)
  enrollHint: string // live coaching ("Te escucho…", "Habla un poco más fuerte")
  enrollMsg: string // status / errors
  startVoiceEnroll: () => void
  recordVoiceLine: () => void
  cancelVoiceEnroll: () => void
  forgetVoice: () => void

  // Face ID (face enrollment) for the signed-in member — mirrors Voice ID, but guided
  // by a live camera preview: the user sees themselves in an oval guide, gets pose
  // directions, and each pose is captured as one sample to the vision-service
  // (CAMERA_VISION_PLAN §6). Auto-captures when a face is detected; manual otherwise.
  faceIdEnabled: boolean
  faceSamples: number // -1 = still checking (don't claim "not enrolled" yet)
  faceActive: boolean // a guided session is open (gates the live preview)
  facePhase: "preview" | "counting" | "saving" | "done"
  faceStep: number // 1-based index of the current pose
  faceTotal: number // number of poses
  facePose: string // the current pose instruction ("Mira al frente")
  facePoseHint: string // the pose's helper line
  faceHint: string // live coaching (brightness / face-in-frame)
  faceReady: boolean // face detected + framed → the guide ring goes green
  faceCount: number // countdown before capture (3,2,1; 0 = none)
  faceAuto: boolean // browser can detect faces → hands-free auto-capture
  faceMsg: string // status / errors
  startFaceEnroll: () => void
  captureFacePose: () => void
  cancelFaceEnroll: () => void
  forgetFace: () => void

  // Google Calendar linking (CALENDAR_PLAN §2/§6). Only shown once calendar-service runs a REAL
  // backend. Two auth modes: "service_account" (members share a calendar with the SA email, then
  // link it by id) and "oauth" (per-account consent). The null simulation backend has nothing to
  // connect.
  calendarEnabled: boolean
  calendarChecking: boolean // status+discovery fetch in flight → loading row, not "not connected"
  calendarAuth: "" | "oauth" | "service_account"
  calendarSaEmail: string // the service-account address members share their calendars with (SA mode)
  calendarFamilyId: string // the currently-designated family calendar id (SA mode)
  // Calendars added to the SA. `reachable` false = added but not shared with the SA yet (pending —
  // share it in Google, then Recheck). `mine` = assigned to the signed-in member; `writable` false =
  // shared read-only (read but never written).
  calDiscovered: { id: string; summary: string; writable: boolean; reachable: boolean; mine: boolean }[]
  calAddId: string // input: a calendar address to register (add first, share in Google, then recheck)
  calendarHouseLinked: boolean // OAuth mode: the shared family/house account is linked
  calendarMineLinked: boolean // the signed-in member has at least one calendar linked
  calendarBusy: boolean // a link/consent/assignment action is in flight
  calendarMsg: string // status / errors
  connectHouseCalendar: () => void // OAuth mode
  connectMyCalendar: () => void // OAuth mode
  disconnectHouseCalendar: () => void
  disconnectMyCalendar: () => void
  setFamilyCal: (id: string) => void // SA mode: designate the family calendar
  toggleMine: (id: string) => void // SA mode: add/remove a calendar from my set
  addCalendarById: () => void // SA mode: register a calendar by its address (add first)
  recheckCalendars: () => void // SA mode: re-probe pending calendars after sharing them
  removeCalendar: (id: string) => void // SA mode: forget a calendar

  // People the cameras have seen — every person gets a default label + a captured
  // face (CAMERA_VISION_PLAN §6). Labeling/linking lives in the REVIEW flow now;
  // this list just shows the roster, with a forget affordance as the
  // mistake-eraser (deleted guests re-enter review on their next sighting).
  // Visible only when the vision-service is up (same gate as Face ID).
  peopleEnabled: boolean
  people: Person[]
  namedGuests: Person[] // labeled guests — review targets ("It's Abuela")
  peopleMsg: string
  forgetPerson: (id: string) => void

  // Recognized-face audit — the images auto-heal folded into a member's profile, so
  // its thresholded choices are reviewable. Opening a household member lists them
  // (worst-match first); "Not me" detaches a wrong one → back to the review queue.
  clustersOpenFor: string // user_id whose audit panel is open ("" = none)
  clustersBusy: boolean
  memberClusters: MemberCluster[]
  toggleClusters: (userId: string) => void
  detachClusterAction: (guestId: string) => void

  // Photo archive ("re-do the soup") — every crop the vision-service permanently
  // archived from a member's recognition, with delete controls. A member's profile
  // is just the running mean of these ingredients: delete the polluted photos, then
  // Rebuild REPLACES the profile using only what remains (server keeps the exact
  // embeddings, so a rebuild needs no face engine and is instant).
  photosOpenFor: string // user_id whose photo panel is open ("" = none)
  photosBusy: boolean
  memberCaptures: (FaceCapture & { kindLabel?: string })[]
  capturesTotal: number // ledger size (the grid shows the newest 500)
  rebuildArmed: boolean // two-tap confirm: first tap arms, second rebuilds
  rebuildBusy: boolean
  togglePhotos: (userId: string) => void
  deleteCaptureAction: (id: number) => void
  rebuildProfile: (userId: string) => void
  openCaptureFace: (cap: FaceCapture) => void

  // Recognition thresholds — the auto-heal/match/suggest levers, viewable + tunable
  // live (persisted server-side, read by the resolver on the next face).
  thresholds: FaceThreshold[]
  saveThreshold: (key: string, value: string) => void
  resetThreshold: (key: string) => void
  openClusterFace: (cluster: MemberCluster) => void

  // Face review — the "Is this you?" card stack over the confidence-tiered queue
  // (vision /people/review). The definitely-them tier auto-merges server-side and
  // never reaches here; `suggest` cards are addressed to ONE member (shown only on
  // that member's login), `unknown` cards go to everyone. The current card is
  // flattened into primitives so the gated overlay is always safe to evaluate
  // (same posture as the lightbox below). The queue itself stays a plain array
  // inside HouseholdService — proxying ~150 card objects onto the bind registered
  // thousands of reactive paths that taxed EVERY later state write.
  reviewCount: number // queue size — all the template ever read of the queue
  reviewOthers: number // cards that look like other members (queued last, answerable)
  reviewHealed: number // clusters auto-merged server-side on the last refresh
  reviewOpen: boolean
  reviewIndex: number // 1-based position within this run
  reviewTotal: number
  reviewHasCard: boolean // false once the run is exhausted → "all caught up"
  reviewThumbUrl: string
  reviewLabel: string
  reviewSightings: number
  reviewScore: number // suggest tier: similarity as 0–100 (0 = hidden)
  reviewHasFaceBox: boolean // the face's position in the photo is known → ring + caption
  reviewNoFace: boolean // detector found NO face in this capture → honest hint, skip/discard
  reviewTier: "" | "suggest" | "unknown"
  reviewSuggestKind: "" | "member" | "guest" // what the suggested identity is
  reviewSuggestName: string // the suggested identity's name ("Is this Ana/Abuela?")
  reviewSuggestIsMe: boolean // suggestion is the signed-in member → "Is this you?"
  // FIXED one-tap answer slots — the same buttons in the same places on EVERY
  // card, so a 150-card run can never swap CTAs under muscle memory. Slots come
  // from the ROSTER (me, then the other members in roster order), NOT from the
  // per-card ranking; the ranking only moves the `reviewLikelyId` highlight.
  // A named-guest candidate gets the stable LAST slot when the card has one.
  // A slot disappears only when that identity was answered "not them" for the
  // cluster (an answer, not a re-rank).
  reviewMeShown: boolean // false only when I already said "not me" on this cluster
  reviewM2Id: string // second/third member slots ('' = none)
  reviewM2Label: string
  reviewM3Id: string
  reviewM3Label: string
  reviewGuestId: string // named-guest slot ('' = none)
  reviewGuestLabel: string
  reviewLikelyId: string // which slot carries the "likely" highlight
  reviewLikelyScore: number // 0–100 shown on the highlighted slot; 0 hides it
  // Answer trail — the last recorded answer stays visible in the header (with
  // Undo when it was a member assign) so a mis-tap is caught immediately, not
  // ten cards later.
  reviewLast: string // e.g. "Person 12 → Ana" ('' = nothing answered yet)
  reviewLastUndoable: boolean
  reviewUndo: () => void
  reviewBusy: boolean
  reviewMsg: string
  // "Clean up" — triage of the review queue (vision /people/review/triage): judge
  // every queued photo against the pipeline's own identity gate, then offer to
  // discard the ones no human could identify either. Two explicit taps: scan
  // (dry run, resumable in time-budgeted slices) → "Discard N".
  cleanPhase: "" | "scanning" | "ready" | "applying"
  cleanScanned: number // photos judged so far (progress while scanning)
  cleanTotal: number
  cleanDiscard: number // unidentifiable photos the service would discard
  cleanKept: number // identifiable + recurring — what stays for review
  cleanMsg: string
  reviewCleanup: () => void
  reviewCleanupApply: () => void
  reviewCleanupCancel: () => void
  openReview: () => void
  closeReview: () => void
  reviewMe: () => void // "It's me" → merge the cluster into my face profile
  reviewYes: () => void // confirm the suggestion (member = me; guest = merge into them)
  reviewNo: () => void // "Not them" → never suggest this identity for the cluster again
  reviewSkip: () => void // defer, client-side only
  reviewDiscard: () => void // stranger / not-a-face crop → delete the cluster
  reviewAssign: (id: string) => void // "It's <member|named guest>" → promote / merge
  reviewNameGuest: (name: string) => void // label a NEW guest; they persist across visits

  // Face lightbox — tapping a gallery photo opens the captured crop full-size so the
  // admin can tell which face a row is about even when the crop holds more than one
  // person. Primitive fields (never a possibly-null object) keep the gated branch
  // safe to evaluate; `openFace` reassigns them so the lightbox region re-renders.
  zoomOpen: boolean
  zoomUrl: string
  zoomLabel: string
  zoomSub: string
  zoomFaceBox: number[] | null // ring THE face when known (multi-face captures); null = none
  // Paged viewer over a member's audit collection: ← → keys / swipe / on-screen arrows.
  zoomIndex: number // 0-based position within the collection
  zoomCount: number // collection size (1 = single image, arrows hidden)
  zoomHasPrev: boolean
  zoomHasNext: boolean
  zoomGuestId: string // current cluster's id ("" for a roster face) → gates the detach CTA
  zoomCaptureId: number // current archived photo's id (0 otherwise) → gates the delete CTA
  zoomDeleteCapture: () => void // delete the archived photo from inside the viewer
  zoomPrev: () => void
  zoomNext: () => void
  zoomDetach: () => void // "Not me" from inside the viewer (same as the thumbnail CTA)
  openFace: (person: Person) => void
  closeFace: () => void
  stopZoom: (event: Event) => void
}
