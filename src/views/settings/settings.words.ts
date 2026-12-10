/** The words the Settings faces and voices sections show, and the body class their full-screen viewers share. */

// The phone nav bar (#nav-bar) is a fixed sibling of #main-content; because
// #main-content is itself position:fixed (its own stacking context at z:auto), a modal
// nested inside it can't out-stack the nav no matter its z-index. The full-image viewer
// wants the whole screen, so we hide the nav for its lifetime via a body class (no
// reflow — the nav is fixed). See nav.scss `body.face-viewer-open`.
export function setViewerNavHidden(on: boolean) {
  document.body.classList.toggle("face-viewer-open", on);
}

// Display words for a capture's `kind` (the key itself stays as the service sends it).
const CAPTURE_KIND_LABELS: Record<string, string> = {
  enroll: "registro",
  match: "reconocida",
  promoted: "confirmada",
  healed: "automática",
  cluster: "agrupada",
  ambiguous: "dudosa",
};
export function captureKindLabel(kind: string): string {
  return CAPTURE_KIND_LABELS[kind] || kind;
}

/** "1 vez en cámara" / "3 veces en cámara". */
export function timesSeen(amount: number): string {
  return `${amount === 1 ? "1 vez" : `${amount} veces`} en cámara`;
}

/** "3 fotos" / "1 foto". */
export function photos(amount: number): string {
  return amount === 1 ? "1 foto" : `${amount} fotos`;
}

/** "3 muestras" / "1 muestra". */
export function samplesText(amount: number): string {
  return amount === 1 ? "1 muestra" : `${amount} muestras`;
}

// The vision-service names an unlabelled cluster "Person N"; show it in Spanish
// (the stored label is untouched).
export function personLabel(label: string): string {
  return label.replace(/^Person (\d+)$/, "Persona $1");
}

/** A capture's timestamp for the lightbox, in the house's locale. */
export function captureWhen(ts: string): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return ts.slice(0, 16);
  return date.toLocaleString("es-MX", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
