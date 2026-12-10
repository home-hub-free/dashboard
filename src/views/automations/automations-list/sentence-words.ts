// The words rule sentences are made of (COPY.md «Rutinas as sentences»): what each kind of
// device, channel and room is called in Spanish, and the small text helpers around them.

type Kind = { art: string; noun: string; fem: boolean };

/** What a device IS, said out loud — used to tell a device apart from a sensor/room/device
 *  of the same name («la luz Cocina»). Categories outside this table get no article. */
export const KIND: Record<string, Kind> = {
  light: { art: "la", noun: "luz", fem: true },
  "dimmable-light": { art: "la", noun: "luz", fem: true },
  "voice-satellite": { art: "la", noun: "bocina", fem: true },
  "evap-cooler": { art: "el", noun: "aire", fem: false },
  blinds: { art: "la", noun: "persiana", fem: true },
  door: { art: "la", noun: "puerta", fem: true },
  camera: { art: "la", noun: "cámara", fem: true },
};

/** Short Spanish kind for pickers and identity chips ("Cocina · cuarto cocina (bocina)"). */
const CATEGORY_LABEL: Record<string, string> = {
  light: "luz",
  "dimmable-light": "luz regulable",
  blinds: "persiana",
  door: "puerta",
  "evap-cooler": "aire",
  "presence-relay": "relevador",
  "voice-satellite": "bocina",
  camera: "cámara",
  printer: "impresora",
  motion: "sensor de movimiento",
  presence: "sensor de presencia",
  "temp/humidity": "sensor de temperatura",
};
export const categoryLabel = (cat: string | undefined): string => (cat ? CATEGORY_LABEL[cat] || cat : "");

/** Known channel keys as nouns: [article, noun]. A key outside the table falls back to the
 *  label the device itself declares. */
export const CHANNEL_NOUN: Record<string, [string, string]> = {
  brightness: ["el", "brillo"],
  position: ["la", "posición"],
  fan: ["el", "ventilador"],
  water: ["la", "bomba de agua"],
  target: ["la", "temperatura deseada"],
  noise: ["los", "sonidos para dormir"],
  volume: ["el", "volumen"],
  mic: ["el", "micrófono"],
  relay: ["el", "relevador"],
  temperature: ["la", "temperatura"],
  humidity: ["la", "humedad"],
};

/** Capitalized channel name for a form control ("Ventilador"), or "" when the key is not a
 *  known one (the caller keeps the device's own declared label). */
export function channelName(key: string): string {
  const noun = CHANNEL_NOUN[key];
  return noun ? cap(noun[1]) : "";
}

/** Rooms whose article we know. Anything else is said as written, without an article. */
export const ROOM_ARTICLE: Record<string, string> = {
  cocina: "la", sala: "la", oficina: "la", recámara: "la", recamara: "la", entrada: "la",
  cochera: "la", lavandería: "la", lavanderia: "la", terraza: "la", azotea: "la", bodega: "la",
  baño: "el", comedor: "el", pasillo: "el", cuarto: "el", patio: "el", garage: "el", garaje: "el",
  estudio: "el", jardín: "el", jardin: "el", taller: "el", sótano: "el", sotano: "el",
  clóset: "el", closet: "el", balcón: "el", balcon: "el",
};

export const DAY_PLURAL = ["domingos", "lunes", "martes", "miércoles", "jueves", "viernes", "sábados"];

export const cap = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
export const norm = (text: string | undefined): string => (text || "").trim().toLowerCase();
const esc = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** A name or value, bold + escaped in html mode, as-is in plain mode. */
export const strong = (text: string, html: boolean): string => (html ? `<strong>${esc(text)}</strong>` : text);
/** «de» + a phrase, contracting «de el» → «del». */
export const de = (phrase: string): string => (phrase.startsWith("el ") ? `del ${phrase.slice(3)}` : `de ${phrase}`);
/** "a, b y c" */
export function listEs(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;
}
