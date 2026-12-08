import { mediaUrl, saveClipEditorState } from '../api';
import type { ClipRecord, SubtitleMode } from '../types';
import type { BrandKitConfig, ClipData, TranscriptSegment, TranscriptWord } from '../types/studio';
import { CAPTION_PRESETS } from '../data/captionPresets';

// Only sounds that are never real words: removing a filler cuts it out of the video, so words such as
// "like" or "actually" must not be matched automatically.
const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'erm', 'er', 'hmm', 'mm']);

const WORDS_PER_SEGMENT = 14;

function buildSegments(clip: ClipRecord): TranscriptSegment[] {
  const duration = clip.end_sec - clip.start_sec;
  const words: TranscriptWord[] = (clip.words || [])
    .map((w, i) => {
      const text = (w.word || w.text || '').trim();
      const start = Math.max(0, w.start - clip.start_sec);
      return {
        id: `w-${clip.id}-${i}`,
        text,
        start: +start.toFixed(3),
        end: +Math.min(duration, Math.max(start + 0.05, w.end - clip.start_sec)).toFixed(3),
        isFiller: FILLERS.has(text.toLowerCase().replace(/[^a-z]/g, '')),
        highlight: null,
      };
    })
    .filter((w) => w.text);

  // Break at sentence ends once a block is long enough to read comfortably.
  const segments: TranscriptSegment[] = [];
  let cur: TranscriptWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    segments.push({ id: `seg-${clip.id}-${segments.length}`, start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  for (const w of words) {
    cur.push(w);
    if ((cur.length >= 6 && /[.?!]$/.test(w.text)) || cur.length >= WORDS_PER_SEGMENT) flush();
  }
  flush();
  return segments;
}

/** Turn a backend clip into editor data. `restore` = load the edits saved earlier; false = a clean start. */
export function buildStudioClip(
  clip: ClipRecord,
  brand: BrandKitConfig | null,
  jobSubtitleMode: SubtitleMode | undefined,
  restore = true
): ClipData {
  const duration = +(clip.end_sec - clip.start_sec).toFixed(3);
  const saved = (restore && clip.editor_state?.version === 2 ? clip.editor_state : {}) as Record<string, any>;
  return {
    id: clip.id,
    projectId: clip.job_id,
    number: String(clip.rank),
    title: clip.title || clip.hook_title || `Clip #${clip.rank}`,
    viralityScore: clip.virality_score,
    reason: clip.reason,
    duration,
    thumbnailUrl: mediaUrl(clip.thumbnail_path),
    template: saved.template ?? clip.caption_template,
    subtitleMode: saved.subtitle_mode ?? (jobSubtitleMode === 'original' ? 'original' : 'replace'),
    presetName:
      saved.preset_name ?? CAPTION_PRESETS.find((p) => p.id === clip.caption_template)?.name ?? clip.caption_template,
    typeface: saved.typeface ?? brand?.defaultTypeface ?? '',
    textCase: saved.text_case ?? brand?.defaultTextCase ?? null,
    keywordHighlight: saved.keyword_highlight ?? brand?.primaryAccent ?? null,
    hudMode: 'clean',
    reframeMode: saved.reframe_mode ?? 'auto-follow',
    manualCenterX: saved.manual_center_x ?? 0.5,
    aspectRatio: saved.aspect_ratio ?? '9:16',
    trimStart: Math.min(saved.trim_start ?? 0, duration),
    trimEnd: Math.min(saved.trim_end ?? duration, duration),
    splitPoints: saved.split_points ?? [],
    cuts: saved.cuts ?? [],
    segments: saved.segments ?? buildSegments(clip),
    brollItems: saved.broll_items ?? [],
    sfxMarkers: saved.sfx_markers ?? [],
  };
}

export async function saveStudioClip(clip: ClipData): Promise<ClipRecord> {
  return saveClipEditorState(clip.id, {
    editor_state: {
      version: 2,
      template: clip.template,
      subtitle_mode: clip.subtitleMode,
      preset_name: clip.presetName,
      typeface: clip.typeface,
      text_case: clip.textCase,
      keyword_highlight: clip.keywordHighlight,
      reframe_mode: clip.reframeMode,
      manual_center_x: clip.manualCenterX,
      aspect_ratio: clip.aspectRatio,
      split_points: clip.splitPoints,
      cuts: clip.cuts,
      segments: clip.segments,
      broll_items: clip.brollItems,
      sfx_markers: clip.sfxMarkers,
    },
    trim_start: clip.trimStart,
    trim_end: clip.trimEnd,
    title: clip.title,
  });
}
