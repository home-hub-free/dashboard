/** A day's recorded clips, decorated for the camera lightbox: labels, timeline geometry, who was seen. */
import { recordingClipUrl, RecordingSegment } from "../../../../utils/server/recordings";

export const DAY_SECONDS = 86_400;

/** One playable clip, decorated for the template: labels + its span on the 24h
 * timeline (`bar` feeds a bindrjs `:style` object binding). */
export type DecoratedSegment = {
  id: number;
  clip: string;
  start: number;
  end: number | null;
  startLabel: string;
  whoLabel: string;
  bar: { left: string; width: string };
};

/** An identity moment ("David entered, 14:03") as a tappable dot on the timeline. */
export type TimelineMark = { key: string; name: string; style: { left: string } };

/** A "moment" chip — one per person-appearance on the selected day (consecutive
 * sightings within 15 min collapse into the first); tap jumps to that instant. */
export type RecordingMoment = { key: string; name: string; time: string; ts: number };

type Sighting = { name: string; ts: number };

export const timeFormat = new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("es-MX", { month: "short", day: "numeric" });

/** Local-day (YYYY-MM-DD) → [start, end] epoch-second window for the segment query. */
export function dayRange(day: string): { start: number; end: number } {
  const start = new Date(`${day}T00:00:00`).getTime() / 1000;
  return { start, end: start + DAY_SECONDS };
}

/** Day-chip label for a local YYYY-MM-DD: "Today" / "Yesterday" / "Jul 4". */
export function dayLabel(day: string): string {
  const start = new Date(`${day}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - start.getTime()) / 86_400_000);
  if (diff === 0) return "Hoy";
  if (diff === 1) return "Ayer";
  return dayFormat.format(start);
}

/** The clip that holds an instant of the day, if one was recorded then. */
export function segmentAt(segments: DecoratedSegment[], time: number): DecoratedSegment | undefined {
  return segments.find((segment) => time >= segment.start && time <= (segment.end ?? time));
}

/** A preview frame `atS` seconds into a segment — same signed token as the clip
 * (the thumb route verifies the identical (seg_id, token) pair). One rendition
 * (h=360) everywhere and the offset snapped to the server's 15s grid CLIENT-side
 * too, so bubble, poster and filmstrip all hit the same browser-cache lines. */
export const thumbUrl = (segment: DecoratedSegment, atS = 0): string =>
  segment.clip.replace("/clip/", "/thumb/") + `&t=${Math.max(0, Math.floor(atS / 15) * 15)}&h=360`;

const dayPct = (time: number, dayStart: number): string =>
  `${Math.min(100, Math.max(0, ((time - dayStart) / DAY_SECONDS) * 100)).toFixed(3)}%`;

/** The named people seen in a clip, each once. */
function namesIn(segment: RecordingSegment): string[] {
  return Array.from(
    new Set((segment.events || []).map((sighted) => sighted.identity?.name).filter((name): name is string => !!name)),
  );
}

/** One clip with the display fields the template renders. Clip length is the native
 * video controls' job — we never print a second duration. */
function decorate(segment: RecordingSegment, dayStart: number): DecoratedSegment {
  const endT = segment.end ?? Date.now() / 1000;
  // Width floor keeps a lone 5-min clip visible (0.35% of a day ≈ invisible).
  const width = Math.max(0.4, ((endT - segment.start) / DAY_SECONDS) * 100);
  return {
    id: segment.id,
    clip: recordingClipUrl(segment),
    start: segment.start,
    end: segment.end,
    startLabel: timeFormat.format(new Date(segment.start * 1000)),
    whoLabel: namesIn(segment).join(", "),
    bar: { left: dayPct(segment.start, dayStart), width: `${width.toFixed(3)}%` },
  };
}

/** Every named sighting of the day, in the clips' order. */
function sightingsIn(segments: RecordingSegment[]): Sighting[] {
  const sightings: Sighting[] = [];
  for (const segment of segments) {
    for (const sighted of segment.events || []) {
      const name = sighted.identity?.name;
      if (name) sightings.push({ name, ts: sighted.ts });
    }
  }
  return sightings;
}

/** The day's identity marks: one dot per person per ~5 minutes, so a long presence
 * doesn't smear into a solid row of dots. */
function marksOf(sightings: Sighting[], dayStart: number): TimelineMark[] {
  const marks: TimelineMark[] = [];
  const seenMarks = new Set<string>();
  for (const { name, ts } of sightings) {
    const key = `${name}@${Math.floor(ts / 300)}`;
    if (seenMarks.has(key)) continue;
    seenMarks.add(key);
    marks.push({ key, name: `${name} · ${timeFormat.format(new Date(ts * 1000))}`, style: { left: dayPct(ts, dayStart) } });
  }
  return marks;
}

/** Moment chips: a person's sightings sorted by time; a >15 min gap starts a
 * new appearance (someone home all evening stays ONE chip, not a chip spam). */
function momentsOf(sightings: Sighting[]): RecordingMoment[] {
  const lastSeen: Record<string, number> = {};
  const moments: RecordingMoment[] = [];
  for (const sighting of [...sightings].sort((first, second) => first.ts - second.ts)) {
    if (sighting.ts - (lastSeen[sighting.name] ?? -Infinity) > 900) {
      moments.push({
        key: `${sighting.name}@${sighting.ts}`,
        name: sighting.name,
        time: timeFormat.format(new Date(sighting.ts * 1000)),
        ts: sighting.ts,
      });
    }
    lastSeen[sighting.name] = sighting.ts;
  }
  return moments;
}

/** Decorate raw segments for the template, with the day's identity marks and moment chips. */
export function decorateSegments(
  raw: RecordingSegment[],
  dayStart: number,
): { segments: DecoratedSegment[]; marks: TimelineMark[]; moments: RecordingMoment[] } {
  const sightings = sightingsIn(raw);
  return {
    segments: raw.map((segment) => decorate(segment, dayStart)),
    marks: marksOf(sightings, dayStart),
    moments: momentsOf(sightings),
  };
}
