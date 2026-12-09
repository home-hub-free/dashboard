export type Sensor = {
  id: string;
  deviceCategory: string;
  manual: boolean;
  name: string;
  value: any;
  type: 'boolean' | 'value'
  ip?: string;
  /** Physical room/area the sensor lives in — install-time topology, user-set in
   * the edit overlay. Drives per-zone routing on the memory/LLM side (the sensor's
   * ingestion topic is homehub/<zone>/<id>/<channel>). */
  zone?: string;
  /** Presence-only: light the sensor's onboard LED while it detects someone
   * (walk-test feedback). Hub-owned config — the device adopts it on its next
   * declare heartbeat (~10s). Absent/true = LED on (the default). */
  ledOnActive?: boolean;
  calibrating?: boolean;
  calPct?: number;
  /** temp/humidity (sensor node): the reading's ± in °C, and the board's on-site
   * self-heating calibration state, both as the device last reported them. */
  acc?: number;
  cal?: ClimateCal;
  /** When "Placed here" was last pressed (epoch s), absent = never. */
  placedAt?: number;
  /** Battery boards (sensor node): seconds asleep between wakes. */
  sleepS?: number;
  /** Battery boards: the cell's charge in % and its voltage (mV), read at the start of
   * the last wake; whether the charger reported a fault; when the reading came (epoch ms). */
  battery?: number;
  batteryMv?: number;
  chargerFault?: boolean;
  batteryAt?: number;
  operationalRanges: string[],
  /** Known kinds have a tuned chip; any other string is a custom-built sensor the
   * hub forwards as-is (rendered from `channels`/`unit`/the raw value). */
  sensorType: 'motion' | 'presence' | 'temp/humidity' | (string & {});
  unit?: string;
  /** Hub-forwarded self-declared channels (custom sensors). */
  channels?: { key: string; kind?: string; unit?: string; label?: string; role?: string }[];
  // Display-time decoration (devices.ts decorateSensor) — never persisted.
  icon?: string;
  /** "boolean" (lamp + Detected/Clear), "th" (temp + humidity metrics), "generic" (one reading). */
  chipKind?: 'boolean' | 'th' | 'generic';
  reading?: string;
  /** Boolean chip text («Hay alguien» / «Vacío»), "" for the other layouts. */
  boolText?: string;
  /** The chip's label inside its room card: the sensor's name, or its kind when the name repeats the room's. */
  chipLabel?: string;
  /** "±0.3" beside a temp/humidity chip's temperature ("" when unknown). */
  accText?: string;
  /** The chip's battery: "75%" ("" for a sensor without one), its level icon, and
   * "low" | "fault" | "" for how it is painted. */
  battText?: string;
  battIcon?: string;
  battState?: string;
}

/** A sensor node's self-heating calibration (hub ClimateCal, from the device). */
export type ClimateCal = {
  /** none (battery node) | uncalibrated | waiting | off | measuring | done | failed */
  state: string;
  n?: number;
  of?: number;
  offset?: number;
  warming?: boolean;
  why?: 'settling' | (string & {});
  placed_at?: number;
  backAt?: number;
}

export type SensorUpdateEvent = {
  id: string,
  value?: any;
  name?: string;
  calibrating?: boolean;
  calPct?: number;
  acc?: number;
  cal?: ClimateCal;
  placedAt?: number;
  battery?: number;
  batteryMv?: number;
  chargerFault?: boolean;
  batteryAt?: number;
}

export type SensorWSEvents = {
  'sensor-declare': (sensor: Sensor) => void;
  'sensor-update': (sensor: SensorUpdateEvent) => void;
}

export type SensorsTabState = {
  sensors: Sensor[],
  sensorTouchEnd: (event: any, sensor: Sensor) => void,
}

// Transient calibration flags carried on the detail-overlay's data copy. They
// are not part of the persisted sensor — only the open overlay reads them.
export type SensorCalibrationState = {
  calibrateArmed?: boolean;       // step 1 pressed → showing the confirm/disclaimer
  calibrationStarting?: boolean;  // confirmed → counting down before the server call
  calibrationCountdown?: number;  // seconds left in that pre-start delay
  calibrating?: boolean;          // server reports a pass is running
  calPct?: number;                // live progress 0–100
  radarDebug?: boolean;           // live radar bins view open (see radar-debug.ts)
  placeArmed?: boolean;           // temp/humidity: "Placed here" pressed, confirm showing
  battLine?: string;              // battery board: "75%"
  battIcon?: string;              // battery board: its level icon
  battNote?: string;              // battery board: full / low / charger fault, one sentence
  battWhen?: string;              // battery board: when the last reading came
  calText?: string;               // temp/humidity: calibration state, one sentence
  accLine?: string;               // temp/humidity: "±0.3 °C · 5.8 °C of board heat removed"
}