// Representative control-plane data for the visual harness — exercises every
// device category (light, dimmable, blinds, evap-cooler, camera, door) and every
// sensor type (motion, presence, temp/humidity), plus a few automation rules so
// the Automations screen has real content to render. Shapes mirror the server's
// GET responses the dashboard consumes on boot (see src/utils/sync.ts).

export const user = {
  id: "u1",
  username: "david",
  displayName: "David",
  prefs: { tone: "casual" },
  owner: true, // the hub's word: this member administers the house (what is the owner's in the Catalina tab is theirs)
};

// Mixed-length display names on purpose — the roster layout must stay aligned
// however long the name is.
export const households = [
  { id: "u1", username: "david", displayName: "David", prefs: { tone: "casual" } },
  { id: "u2", username: "sam", displayName: "Sam", prefs: { tone: "formal" } },
  { id: "u3", username: "alejandra", displayName: "Alejandra Domínguez Cortés", prefs: { tone: "" } },
  { id: "u4", username: "leo", displayName: "Leo", prefs: { tone: "playful" } },
];



export const devices = [
  { id: "dev-ceiling", deviceCategory: "light", name: "Ceiling", zone: "Living Room", value: true, type: "boolean", manual: false, operationalRanges: [] },
  { id: "dev-lamp", deviceCategory: "dimmable-light", name: "Reading Lamp", zone: "Living Room", value: 60, type: "value", manual: false, operationalRanges: [] },
  { id: "dev-blinds", deviceCategory: "blinds", name: "Blinds", zone: "Living Room", value: 80, type: "value", manual: false, operationalRanges: [] },
  { id: "dev-cooler", deviceCategory: "evap-cooler", name: "Evap Cooler", zone: "Living Room", value: { fan: true, water: true, target: 24, "room-temp": 26, "unit-temp": 19 }, type: "value", manual: false, operationalRanges: [] },
  { id: "dev-kitchen", deviceCategory: "light", name: "Kitchen", zone: "Kitchen", value: false, type: "boolean", manual: true, operationalRanges: [] },
  { id: "dev-door", deviceCategory: "door", name: "Back Door", zone: "Kitchen", value: false, type: "boolean", manual: false, operationalRanges: [] },
  { id: "dev-bedroom", deviceCategory: "dimmable-light", name: "Bedroom", zone: "Bedroom", value: 0, type: "value", manual: false, operationalRanges: [] },
  { id: "dev-cam", deviceCategory: "camera", name: "Garage Cam", zone: "Garage", value: null, type: "value", manual: true, operationalRanges: [] },
  // Two satellites: one on battery (readout shows), one without a cell (-1 → hidden).
  // The first also carries a DVP camera (`stream` block → hasCamView): its live view
  // aborts in the harness, so this doubles as the dead-stream render check (the
  // broken-image glyph must never blow the tile layout).
  // dev-sat also carries the sleep-sounds blob (noise/noiseLevel/noiseTimerMin/
  // noiseLayers, complete 6-entry roster, pink on at 45) — dev-sat2 deliberately
  // stays WITHOUT them as the pre-noise-firmware control case (SATELLITE_SLEEP_SOUNDS 6.7).
  { id: "dev-sat", deviceCategory: "voice-satellite", name: "Oficina", zone: "Bedroom", value: { volume: 40, mic: true, battery: 72, flip: true, noise: false, noiseLevel: 60, noiseTimerMin: 0, noiseLayers: [
    { id: "white", on: false, level: 50 },
    { id: "pink", on: true, level: 45 },
    { id: "brown", on: false, level: 45 },
    { id: "rain", on: false, level: 35 },
    { id: "fan", on: false, level: 40 },
    { id: "ocean", on: false, level: 40 },
  ] }, type: "value", manual: false, operationalRanges: [], stream: { proto: "mjpeg", port: 81, path: "/stream" } },
  { id: "dev-sat2", deviceCategory: "voice-satellite", name: "Sala Sat", zone: "Kitchen", value: { volume: 55, mic: false, battery: -1 }, type: "value", manual: false, operationalRanges: [] },
];

export const sensors = [
  { id: "sen-motion", deviceCategory: "sensor", name: "Living Room", zone: "Living Room", value: true, type: "boolean", sensorType: "motion", manual: false, operationalRanges: [] },
  { id: "sen-presence", deviceCategory: "sensor", name: "Hallway", zone: "Hallway", value: false, type: "boolean", sensorType: "presence", manual: false, operationalRanges: [] },
  { id: "sen-th1", deviceCategory: "sensor", name: "Bedroom", zone: "Bedroom", value: "23:45", type: "value", sensorType: "temp/humidity", manual: false, operationalRanges: [] },
  { id: "sen-th2", deviceCategory: "sensor", name: "Living Room", zone: "Living Room", value: "26:40", type: "value", sensorType: "temp/humidity", manual: false, operationalRanges: [] },
  { id: "sen-th3", deviceCategory: "sensor", name: "Outdoor", zone: "Outdoor", value: "28:30", type: "value", sensorType: "temp/humidity", manual: false, operationalRanges: [] },
];

export const effects = [
  { id: 1, trigger: { source: "sensor", nodeId: "sen-motion", channel: "presence" }, arms: [{ when: [{ kind: "sensor", nodeId: "sen-motion", channel: "presence", op: "eq", value: true }], set: { nodeId: "dev-ceiling", channel: "power", value: true } }], enabled: true },
  { id: 2, trigger: { source: "sensor", nodeId: "sen-th2", channel: "temperature" }, arms: [{ when: [{ kind: "sensor", nodeId: "sen-th2", channel: "temperature", op: "gt", value: 25 }], set: { nodeId: "dev-cooler", channel: "fan", value: true } }], enabled: true },
  { id: 3, trigger: { source: "time", at: "23:00" }, arms: [{ when: [], set: { nodeId: "dev-bedroom", channel: "brightness", value: 20 } }], enabled: false },
  { id: 4, trigger: { source: "time", at: "sunset" }, arms: [{ when: [], set: { nodeId: "dev-blinds", channel: "position", value: 0 } }], enabled: true },
];

export const zones = ["Living Room", "Kitchen", "Bedroom", "Hallway", "Garage", "Outdoor"];

export const profiles = { profiles: [{ user_id: "u1", samples: 3 }] };

// Pattern-discovery candidates (memory-service) — the "Suggested for you" cards.
export const candidates = {
  ok: true,
  candidates: [
    {
      id: 1, fingerprint: "fp1", status: "pending",
      trigger: { source: "sensor", nodeId: "sen-motion", channel: "presence", value: true },
      arms: [{ when: [], set: { nodeId: "dev-ceiling", channel: "power", value: true } }],
      evidence: { support: 14, confidence: 0.86, distinctDays: 9, recencyScore: 0.92, firstSeen: "", lastSeen: "" },
      zone: "Living Room", timeBand: "evening",
      line: "Turn on the Ceiling light when motion is detected in the Living Room", matured: true,
    },
    {
      id: 2, fingerprint: "fp2", status: "pending",
      trigger: { source: "sensor", nodeId: "sen-th2", channel: "temperature", value: 25 },
      arms: [{ when: [], set: { nodeId: "dev-cooler", channel: "fan", value: true } }],
      evidence: { support: 6, confidence: 0.61, distinctDays: 4, recencyScore: 0.7, firstSeen: "", lastSeen: "" },
      zone: "Living Room", timeBand: "afternoon",
      line: "Start the cooler fan when the Living Room climbs above 25°", matured: false,
    },
  ],
};

// ── Catalina's tab (hub /harness/*, every member) ───────────────────────────
// The owner's conversations. The open one has the machine switched on and carries every block the transcript draws:
// a question, a thought, a tool of the house that ran, a tool of the machine that failed, one that ran, prose with a
// list, a table and code, and a call to the machine that waits for the owner.
export const harnessInfo = { images: true, modelServer: true };

export const harnessSessions = [
  { id: "h-live", machine: true, talk: null, title: "¿Quién está en casa y qué está encendido?", modified: "2026-07-02T09:04:00Z", messages: 9, busy: true },
  { id: "h-house", machine: false, talk: null, title: "prende la luz de la cocina", modified: "2026-07-02T08:30:00Z", messages: 4, busy: false },
  { id: "h-old", machine: true, talk: null, title: "Why did the kitchen light rule not fire last night?", modified: "2026-07-01T21:10:00Z", messages: 14, busy: false },
];
// What was said to Catalina in the rooms: the owner's «Voz» pane, read only.
export const harnessVoice = [
  { id: "h-voice", machine: false, talk: "cocina", title: "apaga todo", modified: "2026-07-02T07:10:00Z", messages: 3, busy: false },
];

// The harness's own files, as its read-only browser lists them (owner only).
export const harnessFiles: Record<string, any> = {
  "": { path: "", entries: [{ name: "harness", path: "harness", dir: true, size: 0, modified: "2026-07-02T09:00:00Z" }, { name: "var/harness", path: "var/harness", dir: true, size: 0, modified: "2026-07-02T09:00:00Z" }] },
  harness: { path: "harness", entries: [
    { name: "src", path: "harness/src", dir: true, size: 0, modified: "2026-07-02T09:00:00Z" },
    { name: "HOUSE.md", path: "harness/HOUSE.md", dir: false, size: 4022, modified: "2026-07-02T09:00:00Z" },
    { name: "MACHINE.md", path: "harness/MACHINE.md", dir: false, size: 2210, modified: "2026-07-01T09:00:00Z" },
  ] },
  "harness/src": { path: "harness/src", entries: [{ name: "tools.ts", path: "harness/src/tools.ts", dir: false, size: 15200, modified: "2026-07-02T08:00:00Z" }] },
};
export const harnessFileText: Record<string, any> = {
  "harness/HOUSE.md": { path: "harness/HOUSE.md", size: 4022, binary: false, truncated: false, text: "---\ntitle: x\n---\nYou are **Catalina**, the assistant of this house.\n\n# What to do\n- A request: do it with a tool. <b>not markup</b>\n" },
  "harness/src/tools.ts": { path: "harness/src/tools.ts", size: 15200, binary: false, truncated: false, text: "export const MACHINE = [\"read\"];\n// <script>alert(1)</script>\n" },
};

const harnessState = { answer: "write", user: "u1", talk: null, machine: true, name: null, busy: true, thinking: true, mode: "ask", allowed: [], context: { tokens: 5220, window: 8192, percent: 63.7 }, queued: 0 };

export const harnessSnapshots: Record<string, any> = {
  "h-live": {
    t: "snapshot", id: "h-live", ...harnessState,
    items: [
      { k: "user", text: "¿Quién está en casa y qué está encendido?" },
      { k: "think", text: "The picture of the house names who is in each room. The kitchen camera can confirm it." },
      { k: "tool", id: "t1", name: "room_look", args: { room: "cocina" }, done: true, ok: true, text: "cocina: nobody in view", ms: 640 },
      { k: "text", text: "Estás **tú** en la oficina; la sala está vacía.\n\n| Cuarto | Encendido |\n|---|---|\n| cocina | luz al 40 % |\n| oficina | nada |\n\nPara verlo en el hub:\n\n```bash\ncurl -s localhost:8088/state | head\n```" },
      { k: "user", text: "Lee nlu/gema.py y reinicia el servicio de escucha" },
      { k: "tool", id: "t2", name: "read", args: { path: "nlu/gema.py" }, done: true, ok: false, text: "ENOENT: no such file or directory, open '/opt/home-hub-free/nlu/gema.py'", ms: 2 },
      { k: "tool", id: "t3", name: "bash", args: { command: "ls nlu/*.py | head" }, done: true, ok: true, text: "nlu/gemma.py\nnlu/memory.py", ms: 14 },
      { k: "tool", id: "t4", name: "bash", args: { command: "systemctl --user restart nlu-listen" }, done: false },
    ],
    approvals: [{ id: "t4", name: "bash", args: { command: "systemctl --user restart nlu-listen" }, secret: false }],
  },
  // A conversation as every member has them: the house's tools, acting at once.
  "h-house": {
    t: "snapshot", id: "h-house", ...harnessState, machine: false, busy: false, thinking: false, context: { tokens: 1890, window: 8192, percent: 23 },
    items: [
      { k: "user", text: "prende la luz de la cocina" },
      { k: "tool", id: "c2", name: "house_set", args: { devices: "10039254", said: "la luz de la cocina", value: "on" }, done: true, ok: true, text: "Cocina (cocina) is now: on", ms: 40 },
      { k: "text", text: "Listo, ya prendí la luz de la cocina." },
    ],
    approvals: [],
  },
  "h-old": {
    t: "snapshot", id: "h-old", ...harnessState, busy: false, thinking: false, mode: "auto", context: { tokens: 2400, window: 8192, percent: 29.3 },
    items: [
      { k: "user", text: "Why did the kitchen light rule not fire last night?" },
      { k: "compact", text: "The owner asked about rule 162; its trigger is the kitchen presence sensor.", tokensBefore: 9410 },
      { k: "text", text: "Rule 162 only turns the light **off**; nothing turns it on after 20:00." },
    ],
    approvals: [],
  },
  // A room's spoken conversation: it belongs to nobody, and the owner reads it.
  "h-voice": {
    t: "snapshot", id: "h-voice", ...harnessState, answer: "speak", user: null, talk: "cocina", machine: false, busy: false, thinking: false, context: { tokens: 1500, window: 8192, percent: 18 },
    items: [
      { k: "user", text: "apaga todo" },
      { k: "tool", id: "v1", name: "house_set", args: { devices: "10039254", said: "todo", value: "off" }, done: true, ok: true, text: "Cocina (cocina) is now: off", ms: 38 },
      { k: "text", text: "Listo, apagué todo en la cocina." },
    ],
    approvals: [],
  },
};

// vision-service /occupancy — includes a vision-roster-only ONVIF PTZ camera (the
// MC200 pattern: never declares to the hub, tile is synthesized from this poll)
// alongside the hub-declared ESP32 cam above (dev-cam → no ONVIF, no controls).
export const visionOccupancy = {
  zones: { entrance: [{ track: "t1", id: "u1", name: "David", class: "household", confidence: 0.9, since: 0 }] },
  cameras: [
    { id: "dev-cam", zone: "Garage", ip: "10.0.0.9", connected: true, frames_seen: 100, last_frame_age_s: 0.2, detector: "ultralytics", face: "null", rec_mode: "hybrid", onvif: null, events_attached: false, motion_active: null },
    { id: "mc200-entrance", zone: "entrance", ip: "10.0.0.8", connected: true, frames_seen: 4200, last_frame_age_s: 0.1, detector: "ultralytics", face: "insightface", rec_mode: "continuous", onvif: { ptz: true, imaging: true, events: true }, events_attached: true, motion_active: false },
  ],
};

// hub /camera/:id/controls — the one-shot control summary the tile fetches.
export const cameraControls: Record<string, any> = {
  "mc200-entrance": {
    cam_id: "mc200-entrance", zone: "entrance",
    onvif: { ptz: true, imaging: true, events: true }, reachable: true,
    status: { x: 0.05, y: -0.57, move_status: "IDLE" },
    presets: [{ token: "1", name: "hub-home", x: 0.05, y: -0.57 }, { token: "2", name: "Door", x: 0.4, y: -0.3 }],
    imaging: { brightness: 50, saturation: 50, contrast: 50, sharpness: 50 },
  },
};

// ── Agenda (LOCAL_AGENDA) — hub GET /agenda occurrences, built RELATIVE to today so the month
// grid the view opens on always has something to show. Mixed kinds, a recurring reminder, an
// all-day event, a past item and a personal one.
function agendaDay(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const agendaItem = (o: Partial<any>) => ({
  id: "x", kind: "event", title: "", all_day: false, calendar: "casa", for_person: null, zone: null, recurrence: null,
  recurrence_label: "", remind_min: 15, message: null, notes: null, status: "pending", day: "", past: false, ...o,
});
export const agendaItems = [
  agendaItem({ id: "a1", title: "Dentista", start: `${agendaDay(0)}T09:30`, end: `${agendaDay(0)}T10:00`, for_person: "u1", day: "hoy", past: true }),
  agendaItem({ id: "a2", kind: "reminder", title: "Sacar la basura", message: "Sacar la basura", start: `${agendaDay(0)}T20:00`, recurrence: "weekly:2", recurrence_label: "cada martes", remind_min: 0, day: "hoy" }),
  agendaItem({ id: "a3", title: "Junta con el equipo", start: `${agendaDay(1)}T11:00`, end: `${agendaDay(1)}T12:00`, zone: "Office", day: "mañana", notes: "Traer el reporte" }),
  agendaItem({ id: "a4", title: "Cumple de Ana", start: agendaDay(3), all_day: true, remind_min: 1440 }),
  agendaItem({ id: "a5", kind: "reminder", title: "Vitaminas", message: "Vitaminas", start: `${agendaDay(1)}T08:00`, recurrence: "daily", recurrence_label: "cada día", remind_min: 0, for_person: "u3" }),
  agendaItem({ id: "a5", kind: "reminder", title: "Vitaminas", message: "Vitaminas", start: `${agendaDay(2)}T08:00`, recurrence: "daily", recurrence_label: "cada día", remind_min: 0, for_person: "u3" }),
  agendaItem({ id: "a6", title: "Pago de la luz", start: `${agendaDay(-3)}T18:00`, past: true }),
  agendaItem({ id: "a7", title: "Vacaciones en la playa", start: `${agendaDay(12)}T06:00`, remind_min: null }),
  // One calendar (2026-12-04): a reminder stored as an event said at its start, «cuando te vea»; a device change.
  agendaItem({ id: "a8", title: "Cortarme el pelo", message: "Cortarme el pelo", start: agendaDay(4), all_day: true, remind_min: 0, for_person: "u1", recurrence: "monthly/3" }),
  agendaItem({ id: "a9", title: "Apagar Aire (sala)", start: `${agendaDay(4)}T23:00`, remind_min: 0, recurrence: "daily", action: [{ id: "aire-sala", value: false }] }),
];
