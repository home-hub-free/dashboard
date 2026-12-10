/**
 * The lightbox's filmstrip: frames spanning the visible timeline window — the
 * "find it by looking" surface. Imperative DOM (no bindings inside the
 * container), rebuilt on day load / zoom / pan.
 */
import { getOverlayData } from "../../../../components/overlay-modal/overlay-modal";
import { LiveView, tlScroll, tlStrip } from "./live.state";
import { playSegment } from "./playback";
import { dayRange, DAY_SECONDS, DecoratedSegment, thumbUrl, timeFormat } from "./recordings";

function cellButton(time: number): { cell: HTMLButtonElement; label: HTMLSpanElement } {
  const cell = document.createElement("button");
  cell.type = "button";
  cell.className = "cam-strip-cell";
  const label = document.createElement("span");
  label.textContent = timeFormat.format(new Date(time * 1000));
  return { cell, label };
}

/** A cell with a frame of its segment. A filmstrip tap is "found it, go" — attach immediately, no settle. */
function frameCell(view: LiveView, segment: DecoratedSegment, time: number): HTMLButtonElement {
  const { cell, label } = cellButton(time);
  const image = document.createElement("img");
  image.src = thumbUrl(segment, time - segment.start);
  image.alt = "";
  cell.append(image, label);
  cell.addEventListener("click", () => {
    const now = getOverlayData();
    const current = (now?.segments || []).find((candidate: DecoratedSegment) => candidate.clip === segment.clip);
    if (now?.mode === "rec" && current) playSegment(view, now, current, Math.max(0, time - current.start));
  });
  return cell;
}

function emptyCell(time: number): HTMLButtonElement {
  const { cell, label } = cellButton(time);
  const placeholder = document.createElement("i");
  placeholder.className = "cam-strip-ph";
  cell.append(placeholder, label);
  cell.classList.add("empty");
  cell.disabled = true;
  return cell;
}

/** One cell of the strip. It shows a frame from ANY segment overlapping its slice of
 * the window (center-clamped into the segment) — a short clip inside a wide cell
 * still surfaces; truly empty stretches stay placeholders. */
function stripCell(view: LiveView, segments: DecoratedSegment[], cellStart: number, cellEnd: number): HTMLButtonElement {
  const center = (cellStart + cellEnd) / 2;
  const segment = segments.find(
    (candidate) => candidate.start < cellEnd && (candidate.end ?? Number.MAX_SAFE_INTEGER) > cellStart);
  if (!segment) return emptyCell(center);
  const time = Math.max(segment.start, Math.min(center, (segment.end ?? segment.start + 1) - 1));
  return frameCell(view, segment, time);
}

export function renderStrip(view: LiveView) {
  const strip = tlStrip();
  const scroll = tlScroll();
  const live = getOverlayData();
  if (!strip) return;
  const segments: DecoratedSegment[] = live?.segments || [];
  if (!scroll || live?.mode !== "rec" || !live.selectedDay || !segments.length) {
    strip.replaceChildren();
    return;
  }
  const dayStart = dayRange(live.selectedDay).start;
  const viewW = scroll.clientWidth || 1;
  const windowStart = scroll.scrollLeft / (viewW * view.zoom); // visible window, day fracs
  const windowSpan = 1 / view.zoom;
  const cells = Math.max(4, Math.min(14, Math.floor(viewW / 84)));
  const instant = (column: number) => dayStart + (windowStart + windowSpan * (column / cells)) * DAY_SECONDS;
  const fragment = document.createDocumentFragment();
  for (let column = 0; column < cells; column++) {
    fragment.append(stripCell(view, segments, instant(column), instant(column + 1)));
  }
  strip.replaceChildren(fragment);
}
