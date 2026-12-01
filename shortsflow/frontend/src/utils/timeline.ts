import type { ClipData, TimelineCut, TranscriptWord } from '../types/studio';

/** Mirrors backend app/pipeline/timeline.py so the preview matches the export. */
export interface KeepRange {
  start: number;
  end: number;
}

const MIN_KEEP_SEC = 0.1;

type Edits = Pick<ClipData, 'duration' | 'trimStart' | 'trimEnd' | 'cuts'>;

export function keepRanges(clip: Edits): KeepRange[] {
  const hi = Math.min(clip.duration, clip.trimEnd);
  const keeps: KeepRange[] = [];
  let cursor = clip.trimStart;
  for (const cut of [...clip.cuts].sort((a, b) => a.start - b.start)) {
    const start = Math.max(clip.trimStart, cut.start);
    const end = Math.min(hi, cut.end);
    if (end <= start) continue;
    if (start > cursor) keeps.push({ start: cursor, end: start });
    cursor = Math.max(cursor, end);
  }
  if (cursor < hi) keeps.push({ start: cursor, end: hi });
  return keeps.filter((k) => k.end - k.start >= MIN_KEEP_SEC);
}

export const editedDuration = (keeps: KeepRange[]) => keeps.reduce((sum, k) => sum + k.end - k.start, 0);

export const isKept = (t: number, keeps: KeepRange[]) => keeps.some((k) => t >= k.start && t < k.end);

export const isWordKept = (w: TranscriptWord, keeps: KeepRange[]) => isKept((w.start + w.end) / 2, keeps);

/** Clip time -> time in the edited video. */
export function mapTime(t: number, keeps: KeepRange[]): number {
  let out = 0;
  for (const k of keeps) {
    if (t < k.start) break;
    out += Math.min(t, k.end) - k.start;
  }
  return out;
}

/** `t` itself if it is kept, else the start of the next kept part, or null past the end. */
export function nextKeptTime(t: number, keeps: KeepRange[]): number | null {
  for (const k of keeps) {
    if (t < k.start) return k.start;
    if (t < k.end) return t;
  }
  return null;
}

/** Un-cut [start, end], keeping whatever else each overlapping cut removed. */
export function restoreRange(cuts: TimelineCut[], start: number, end: number): TimelineCut[] {
  return cuts.flatMap((c) => {
    if (c.end <= start || c.start >= end) return [c];
    const rest: TimelineCut[] = [];
    if (c.start < start) rest.push({ ...c, id: `${c.id}a`, end: start });
    if (c.end > end) rest.push({ ...c, id: `${c.id}b`, start: end });
    return rest;
  });
}

/** Kept words on the edited timeline, grouped into caption lines the same way the renderer does. */
export function captionGroups(clip: ClipData, keeps: KeepRange[]): TranscriptWord[][] {
  const groups: TranscriptWord[][] = [];
  let cur: TranscriptWord[] = [];
  for (const seg of clip.segments) {
    for (const word of seg.words) {
      if (!isWordKept(word, keeps)) continue;
      const w = { ...word, start: mapTime(word.start, keeps), end: mapTime(word.end, keeps) };
      if (cur.length && (cur.length >= 4 || w.start - cur[cur.length - 1].end > 0.5)) {
        groups.push(cur);
        cur = [];
      }
      cur.push(w);
    }
  }
  if (cur.length) groups.push(cur);
  return groups;
}
