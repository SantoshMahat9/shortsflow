import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarClock, MoreHorizontal, RotateCcw, Sparkles, Undo2, Redo2, Save } from 'lucide-react';
import {
  BrandKitConfig,
  ClipData,
  HighlightColor,
  TimelineCut,
  TranscriptWord,
  BrollItem,
  SfxMarker,
} from '../types/studio';
import { playSfxPreview } from '../utils/audioSynth';
import { editedDuration, isWordKept, keepRanges, nextKeptTime, restoreRange } from '../utils/timeline';
import { DiagnosticsPanel } from './inspector/DiagnosticsPanel';
import { TimelineEditor } from './inspector/TimelineEditor';
import { TranscriptPanel } from './inspector/TranscriptPanel';
import { PreviewState, VideoPlayerPanel } from './inspector/VideoPlayerPanel';
import { SfxModal } from './inspector/SfxModal';
import { BrollModal } from './inspector/BrollModal';
import { SilenceModal } from './inspector/SilenceModal';
import { API_BASE, renderEditorPreview, SilenceInterval } from '../api';

let cutCounter = 0;
const newCut = (start: number, end: number, reason: TimelineCut['reason']): TimelineCut => ({
  id: `cut-${Date.now()}-${cutCounter++}`,
  start: +start.toFixed(3),
  end: +end.toFixed(3),
  reason,
});

const STOPWORDS = new Set(
  'about after again because before being could didnt doesnt doing every going gonna having really should something their there these thing things think those through wanna where which while would youre'.split(' ')
);

interface InspectorViewProps {
  projectTitle: string;
  clips: ClipData[];
  activeClip: ClipData;
  brandKit: BrandKitConfig;
  onSelectClip: (clipId: string) => void;
  onUpdateClip: (clipId: string, updater: (prev: ClipData) => ClipData) => void;
  onResetClip: (clipId: string) => void;
  onSaveClip: (clip: ClipData) => Promise<void>;
  onBackToProject: () => void;
  onOpenExport: () => void;
  onOpenPresets: () => void;
  onShowToast: (msg: string) => void;
}

export const InspectorView: React.FC<InspectorViewProps> = ({
  projectTitle,
  clips,
  activeClip,
  brandKit,
  onSelectClip,
  onUpdateClip,
  onResetClip,
  onSaveClip,
  onBackToProject,
  onOpenExport,
  onOpenPresets,
  onShowToast,
}) => {
  const [playhead, setPlayhead] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(true);
  const [volume, setVolume] = useState(0.8);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [moreClipsOpen, setMoreClipsOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedClip, setLastSavedClip] = useState<ClipData>(activeClip);
  const [preview, setPreview] = useState<PreviewState>({ status: 'loading' });

  const [sfxAt, setSfxAt] = useState<number | null>(null);
  const [brollAt, setBrollAt] = useState<number | null>(null);
  const [silenceModalOpen, setSilenceModalOpen] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const clipRef = useRef(activeClip);
  clipRef.current = activeClip;

  const keeps = useMemo(() => keepRanges(activeClip), [activeClip]);
  const allWords = useMemo(() => activeClip.segments.flatMap((seg) => seg.words), [activeClip.segments]);

  const edit = useCallback(
    (patch: (prev: ClipData) => Partial<ClipData>) => {
      onUpdateClip(clipRef.current.id, (prev) => ({ ...prev, ...patch(prev) }));
    },
    [onUpdateClip]
  );

  // Undo / redo: record every change to the clip, wherever it came from (panels, presets, Brand Kit).
  // Changes less than 400ms apart (dragging a handle or slider) become one undo step.
  const history = useRef({ stack: [activeClip], idx: 0, at: 0 });
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const refreshHistory = () => {
    const h = history.current;
    setHistoryState({ canUndo: h.idx > 0, canRedo: h.idx < h.stack.length - 1 });
  };
  useEffect(() => {
    const h = history.current;
    const now = Date.now();
    if (h.stack[0].id !== activeClip.id) {
      history.current = { stack: [activeClip], idx: 0, at: 0 };
    } else if (h.stack[h.idx] !== activeClip) {
      const merge = h.idx > 0 && now - h.at < 400;
      h.stack = [...h.stack.slice(0, merge ? h.idx : h.idx + 1), activeClip].slice(-50);
      h.idx = h.stack.length - 1;
      h.at = now;
    }
    refreshHistory();
  }, [activeClip]);

  const stepHistory = (delta: number) => {
    const h = history.current;
    const target = h.stack[h.idx + delta];
    if (!target) return;
    h.idx += delta;
    h.at = 0;
    onUpdateClip(target.id, () => target);
  };
  const handleUndo = () => stepHistory(-1);
  const handleRedo = () => stepHistory(1);

  const seek = (time: number) => {
    const t = Math.min(clipRef.current.duration, Math.max(0, time));
    setPlayhead(t);
    if (videoRef.current) videoRef.current.currentTime = t;
  };

  useEffect(() => {
    setPlayhead(activeClip.trimStart > 0 ? activeClip.trimStart : 0);
    setSelectedIds([]);
    setLastSavedClip(activeClip);
  }, [activeClip.id]);

  const hasUnsavedChanges = activeClip !== lastSavedClip;

  // Uncut preview of the clip in the chosen layout. Captions and cuts are applied live in the player.
  const previewCenter = activeClip.reframeMode === 'manual' ? activeClip.manualCenterX : 0.5;
  const previewCacheRef = useRef<Map<string, PreviewState>>(new Map());
  useEffect(() => {
    const cacheKey = `${activeClip.id}|${activeClip.aspectRatio}|${activeClip.reframeMode}|${activeClip.subtitleMode}|${previewCenter.toFixed(2)}`;
    const cached = previewCacheRef.current.get(cacheKey);
    if (cached) {
      setPreview(cached);
      return;
    }
    let stale = false;
    const controller = new AbortController();
    setIsPlaying(false);
    setPreview({ status: 'loading' });
    const delayMs = activeClip.reframeMode === 'manual' ? 320 : 100;
    const timer = window.setTimeout(async () => {
      try {
        const res = await renderEditorPreview(
          activeClip.id,
          {
            aspect_ratio: activeClip.aspectRatio,
            reframe_mode: activeClip.reframeMode,
            manual_center_x: previewCenter,
            subtitle_mode: activeClip.subtitleMode,
          },
          controller.signal
        );
        if (!stale) {
          const nextState: PreviewState = { status: 'ready', url: `${API_BASE}${res.video_url}`, note: res.note };
          previewCacheRef.current.set(cacheKey, nextState);
          setPreview(nextState);
        }
      } catch (err: unknown) {
        if (!stale && !(err instanceof DOMException && err.name === 'AbortError')) {
          setPreview({ status: 'error', message: err instanceof Error ? err.message : 'Preview failed' });
        }
      }
    }, delayMs);
    return () => {
      stale = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [activeClip.id, activeClip.aspectRatio, activeClip.reframeMode, activeClip.subtitleMode, previewCenter]);

  const togglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (preview.status !== 'ready' || keeps.length === 0) return;
    const next = nextKeptTime(playhead, keeps);
    if (next === null) seek(keeps[0].start);
    else if (Math.abs(next - playhead) > 0.02) seek(next);
    setIsPlaying(true);
  };

  // The video is the clock: skip cut sections, fire SFX previews and follow with the playhead.
  useEffect(() => {
    if (!isPlaying) {
      videoRef.current?.pause();
      return;
    }
    videoRef.current?.play().catch(() => setIsPlaying(false));
    let rafId = 0;
    let last = videoRef.current?.currentTime ?? 0;
    const tick = () => {
      const v = videoRef.current;
      if (v && !v.seeking && v.readyState >= 2) {
        const clip = clipRef.current;
        const ranges = keepRanges(clip);
        const t = v.currentTime;
        const next = v.ended ? null : nextKeptTime(t, ranges);
        if (next === null) {
          if (!isLooping || ranges.length === 0) {
            setIsPlaying(false);
            return;
          }
          last = ranges[0].start;
          v.currentTime = last;
          setPlayhead(last);
          v.play().catch(() => setIsPlaying(false));
        } else if (next > t + 0.01) {
          last = next;
          v.currentTime = next;
          setPlayhead(next);
        } else {
          clip.sfxMarkers.forEach((m) => {
            if (last < m.time && t >= m.time) playSfxPreview(m.type, volume);
          });
          last = t;
          setPlayhead(t);
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, isLooping, volume]);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSaveClip(clipRef.current);
      setLastSavedClip(clipRef.current);
      onShowToast('Edits saved');
    } catch (err: unknown) {
      onShowToast(`NOT saved: ${err instanceof Error ? err.message : 'the backend did not respond'}`);
    } finally {
      setIsSaving(false);
    }
  };

  // ------------------------------------------------------------------ transcript edits
  const handleSelectWord = (word: TranscriptWord, extend = false) => {
    const anchor = allWords.findIndex((w) => w.id === selectedIds[0]);
    const clicked = allWords.findIndex((w) => w.id === word.id);
    if (extend && anchor >= 0) {
      // Keep the first selected word as the anchor when the range is extended again.
      const range = allWords.slice(Math.min(anchor, clicked), Math.max(anchor, clicked) + 1).map((w) => w.id);
      setSelectedIds(clicked < anchor ? range.reverse() : range);
      return;
    }
    setSelectedIds([word.id]);
    seek(word.start + 0.02);
  };

  const handleUpdateWordText = (wordId: string, newText: string) =>
    edit((prev) => ({
      segments: prev.segments.map((seg) => ({
        ...seg,
        words: seg.words.map((w) => (w.id === wordId ? { ...w, text: newText } : w)),
      })),
    }));

  /** Remove the words from the video, or bring them back if they are all cut already. */
  const handleToggleCutWords = (ids: string[]) => {
    const words = allWords.filter((w) => ids.includes(w.id));
    if (words.length === 0) return;
    const start = words[0].start;
    const end = words[words.length - 1].end;
    if (words.every((w) => !isWordKept(w, keeps))) {
      edit((prev) => ({
        cuts: restoreRange(prev.cuts, start, end),
        trimStart: Math.min(prev.trimStart, start),
        trimEnd: Math.max(prev.trimEnd, end),
      }));
    } else {
      edit((prev) => ({ cuts: [...prev.cuts, newCut(start, end, 'manual')] }));
    }
  };

  const handleRemoveFillers = () => {
    const fillers = allWords.filter((w) => w.isFiller && isWordKept(w, keeps));
    edit((prev) => ({ cuts: [...prev.cuts, ...fillers.map((w) => newCut(w.start, w.end, 'filler'))] }));
    onShowToast(`Cut ${fillers.length} filler word(s) from the video`);
  };

  // Highlight numbers and the longest uncommon word of each sentence block.
  const handleAutoHighlight = () => {
    const color: HighlightColor = activeClip.keywordHighlight ?? 'yellow';
    const picked = new Set<string>();
    activeClip.segments.forEach((seg) => {
      let best: { id: string; len: number } | null = null;
      for (const w of seg.words) {
        const clean = w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
        if (/\p{N}/u.test(clean)) picked.add(w.id);
        else if (clean.length >= 5 && !STOPWORDS.has(clean) && clean.length > (best?.len ?? 0)) {
          best = { id: w.id, len: clean.length };
        }
      }
      if (best) picked.add(best.id);
    });
    edit((prev) => ({
      segments: prev.segments.map((seg) => ({
        ...seg,
        words: seg.words.map((w) => (picked.has(w.id) ? { ...w, highlight: color } : w)),
      })),
    }));
    onShowToast(`Highlighted ${picked.size} keyword(s)`);
  };

  const handleChangeWordHighlight = (wordId: string, color: HighlightColor) =>
    edit((prev) => ({
      segments: prev.segments.map((seg) => ({
        ...seg,
        words: seg.words.map((w) =>
          w.id === wordId ? { ...w, highlight: w.highlight === color ? null : color } : w
        ),
      })),
    }));

  // ------------------------------------------------------------------ timeline edits
  const handleAddSfx = (marker: Omit<SfxMarker, 'id'>) => {
    edit((prev) => ({ sfxMarkers: [...prev.sfxMarkers, { ...marker, id: `sfx-${Date.now()}` }] }));
    playSfxPreview(marker.type, volume);
  };

  const handleAddBroll = (item: Omit<BrollItem, 'id'>) =>
    edit((prev) => ({ brollItems: [...prev.brollItems, { ...item, id: `br-${Date.now()}` }] }));

  const handleSplitAtPlayhead = () => {
    const { trimStart, trimEnd, splitPoints } = activeClip;
    if (playhead <= trimStart + 0.2 || playhead >= trimEnd - 0.2) {
      onShowToast('Move the playhead inside the clip to split it');
      return;
    }
    if (splitPoints.some((sp) => Math.abs(sp - playhead) < 0.2)) return;
    edit((prev) => ({ splitPoints: [...prev.splitPoints, playhead].sort((a, b) => a - b) }));
  };

  const handleSetTrimIn = () => {
    const nextStart = +Math.min(Math.max(0, playhead), activeClip.trimEnd - 1).toFixed(2);
    edit(() => ({ trimStart: nextStart }));
    onShowToast(`Trim In set to ${nextStart.toFixed(1)}s`);
  };

  const handleSetTrimOut = () => {
    const nextEnd = +Math.max(Math.min(activeClip.duration, playhead), activeClip.trimStart + 1).toFixed(2);
    edit(() => ({ trimEnd: nextEnd }));
    onShowToast(`Trim Out set to ${nextEnd.toFixed(1)}s`);
  };

  const handleClearCutsAndTrim = () => {
    edit((prev) => ({ cuts: [], splitPoints: [], trimStart: 0, trimEnd: prev.duration }));
    onShowToast('Restored all cuts and trim range');
  };

  /** Cut the part between the two split points around the playhead (or cut selected words if no splits exist). */
  const handleDeleteSection = () => {
    if (activeClip.splitPoints.length === 0) {
      if (selectedIds.length > 0) {
        handleToggleCutWords(selectedIds);
        return;
      }
      onShowToast('Split the clip (S) first, or select words in the transcript to cut');
      return;
    }
    const edges = [
      activeClip.trimStart,
      ...activeClip.splitPoints.filter((p) => p > activeClip.trimStart && p < activeClip.trimEnd),
      activeClip.trimEnd,
    ];
    const i = edges.findIndex((e, k) => k < edges.length - 1 && playhead >= e && playhead < edges[k + 1]);
    if (i < 0) return;
    const cut = newCut(edges[i], edges[i + 1], 'manual');
    if (keepRanges({ ...activeClip, cuts: [...activeClip.cuts, cut] }).length === 0) {
      onShowToast('That is the last part of the clip, so it cannot be deleted');
      return;
    }
    edit((prev) => ({ cuts: [...prev.cuts, cut] }));
  };

  const handleApplySilenceCuts = (intervals: SilenceInterval[]) => {
    // Leave a short breath on both sides so words are never clipped.
    const pad = 0.08;
    const cuts = intervals
      .filter((i) => i.end - i.start > pad * 2 + 0.1)
      .map((i) => newCut(i.start + pad, i.end - pad, 'silence'));
    const before = editedDuration(keeps);
    const after = keepRanges({ ...activeClip, cuts: [...activeClip.cuts, ...cuts] });
    if (after.length === 0) {
      onShowToast('Those pauses cover the whole clip, so nothing was cut');
      return;
    }
    edit((prev) => ({ cuts: [...prev.cuts, ...cuts] }));
    onShowToast(`Removed ${cuts.length} pause(s): ${(before - editedDuration(after)).toFixed(1)}s shorter`);
  };

  // Keyboard shortcuts. The ref always holds this render's handlers, so they never act on stale edits.
  const modalOpen = sfxAt !== null || brollAt !== null || silenceModalOpen;
  const onKeyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  onKeyRef.current = (e) => {
    const target = e.target as HTMLElement;
    if (modalOpen || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    const key = e.key.toLowerCase();
    const run = (fn: () => void) => {
      e.preventDefault();
      fn();
    };
    if (e.ctrlKey || e.metaKey) {
      if (key === 'z') run(e.shiftKey ? handleRedo : handleUndo);
      else if (key === 'y') run(handleRedo);
      else if (key === 's') run(handleSave);
      return;
    }
    if (e.code === 'Space') {
      if (target.tagName === 'BUTTON') target.blur(); // Space would also click the focused button
      run(togglePlay);
    } else if (key === 's') run(handleSplitAtPlayhead);
    else if (key === 'i') run(handleSetTrimIn);
    else if (key === 'o') run(handleSetTrimOut);
    else if (e.key === 'Home') run(() => seek(clipRef.current.trimStart));
    else if (e.key === 'End') run(() => seek(clipRef.current.trimEnd));
    else if (e.key === 'ArrowLeft') run(() => seek(playhead - 0.5));
    else if (e.key === 'ArrowRight') run(() => seek(playhead + 0.5));
    else if (e.key === 'Delete' && selectedIds.length > 0) run(() => handleToggleCutWords(selectedIds));
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKeyRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const primaryClips = clips.slice(0, 4);

  return (
    <div className="flex flex-col w-full">
      {/* Top Studio Navigation Sub-Header Bar */}
      <div className="px-4 lg:px-6 py-2.5 bg-[#1c1b1d] flex flex-wrap items-center justify-between gap-3 border-b border-[#4a4455]/20">
        {/* Breadcrumb & Quick Clip Switcher */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBackToProject}
            className="flex items-center gap-1.5 text-[#ccc3d8] hover:text-[#d2bbff] transition-colors text-[12px] group whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
            <span>Clip Studio</span>
            <span className="text-[#4a4455]">/</span>
            <span className="text-[#e5e1e4] font-semibold text-[13px] tracking-tight truncate max-w-[230px] sm:max-w-none">
              {projectTitle}
            </span>
          </button>

          {/* Clip Switcher */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#0e0e10] rounded-lg relative">
            <span className="font-mono text-[11px] text-[#958da1] px-2 uppercase tracking-wider">
              Clips
            </span>
            {primaryClips.map((c) => {
              const isSelected = c.id === activeClip.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectClip(c.id)}
                  className={`px-2.5 py-1 rounded font-mono text-[12px] flex items-center gap-1.5 transition-all tabular-nums whitespace-nowrap ${
                    isSelected
                      ? 'bg-[#7c3aed] text-[#ede0ff] shadow-[0_0_12px_rgba(124,58,237,0.4)] font-bold'
                      : 'bg-[#201f22] text-[#ccc3d8] hover:text-[#e5e1e4]'
                  }`}
                >
                  <span>{c.number}</span>
                  <span className={isSelected ? 'text-[#ede0ff]' : 'text-[#4edea3]'}>
                    {c.viralityScore > 0 ? c.viralityScore : 'Manual'}
                  </span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setMoreClipsOpen((v) => !v)}
              aria-label="More clips"
              className="p-1 rounded text-[#958da1] hover:text-[#e5e1e4] hover:bg-[#201f22] transition-colors"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {moreClipsOpen && (
              <div className="absolute top-10 right-0 w-64 rounded-xl bg-[#201f22] ring-1 ring-[#4a4455]/60 shadow-2xl p-2 z-40">
                <div className="px-2 py-1 text-[11px] font-mono text-[#958da1]">
                  All Project Clips ({clips.length})
                </div>
                {clips.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      onSelectClip(c.id);
                      setMoreClipsOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left text-[12px] ${
                      c.id === activeClip.id
                        ? 'bg-[#7c3aed]/40 text-[#ede0ff]'
                        : 'hover:bg-[#2a2a2c] text-[#ccc3d8]'
                    }`}
                  >
                    <span className="truncate">
                      #{c.number} · {c.title}
                    </span>
                    <span className="font-mono text-[#4edea3] ml-2 tabular-nums">
                      {c.viralityScore > 0 ? c.viralityScore : 'Manual'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Undo / Redo & Save Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleUndo}
            disabled={!historyState.canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="p-1.5 rounded-lg bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4] disabled:opacity-35 transition-colors"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={!historyState.canRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="p-1.5 rounded-lg bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4] disabled:opacity-35 transition-colors"
          >
            <Redo2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            title={hasUnsavedChanges ? 'Unsaved changes (Ctrl+S)' : 'All edits saved (Ctrl+S)'}
            className={`px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              hasUnsavedChanges
                ? 'bg-[#2a2438] hover:bg-[#352c49] text-[#ede0ff] ring-1 ring-[#d2bbff]/45'
                : 'bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4]'
            }`}
          >
            <Save className="w-3.5 h-3.5 text-[#4edea3]" />
            <span>{isSaving ? 'Saving...' : hasUnsavedChanges ? 'Save*' : 'Saved'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onResetClip(activeClip.id);
              onShowToast(`Reset clip ${activeClip.number}. Press Undo to get your edits back.`);
            }}
            className="px-3 py-1.5 rounded-lg bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4] text-[12px] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          <button
            type="button"
            onClick={onBackToProject}
            title="Export first, then schedule or publish the clip from its card in Clip Studio"
            className="px-3.5 py-1.5 rounded-lg bg-[#2a2a2c] hover:bg-[#39393b] text-[#e5e1e4] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <CalendarClock className="w-3.5 h-3.5 text-[#d2bbff]" />
            <span>Publish in Clip Studio</span>
          </button>

          <button
            type="button"
            onClick={onOpenExport}
            className="px-4 py-1.5 rounded-lg bg-[#7c3aed] hover:bg-[#732ee4] text-[#ede0ff] font-[var(--font-display)] font-semibold text-[13px] flex items-center gap-1.5 shadow-[0_0_16px_rgba(124,58,237,0.35)] transition-all whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-4 h-4 fill-current" />
            <span>Export ({activeClip.aspectRatio})</span>
          </button>
        </div>
      </div>

      <div className="px-4 lg:px-6 py-2 bg-[#161518] border-b border-[#4a4455]/15 flex flex-wrap items-center gap-2">
        <span className="font-mono text-[10px] uppercase tracking-wider text-[#958da1]">Clip Title</span>
        <input
          type="text"
          value={activeClip.title}
          onChange={(e) => edit(() => ({ title: e.target.value }))}
          maxLength={140}
          aria-label="Clip title"
          className="flex-1 min-w-[200px] max-w-xl bg-[#0e0e10] border border-[#4a4455]/30 rounded-lg px-2.5 py-1 text-[12px] font-medium text-[#e5e1e4] focus:outline-none focus:border-[#d2bbff]/60"
        />
        {hasUnsavedChanges && (
          <span className="font-mono text-[10px] text-amber-300">Unsaved edits · press Ctrl+S</span>
        )}
      </div>

      {/* Primary 3-Column Studio Canvas */}
      <div className="grid grid-cols-12 gap-2 p-2 bg-[#0e0e10]">
        <TranscriptPanel
          clip={activeClip}
          keeps={keeps}
          playhead={playhead}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedIds={selectedIds}
          onSelectWord={handleSelectWord}
          onToggleCutWords={handleToggleCutWords}
          onUpdateWordText={handleUpdateWordText}
          onRemoveFillers={handleRemoveFillers}
          onAutoHighlight={handleAutoHighlight}
          onChangeWordHighlight={handleChangeWordHighlight}
          onInjectSfxAtWord={(w) => setSfxAt(w.start)}
          onInjectBrollAtWord={(w) => setBrollAt(w.start)}
        />

        <VideoPlayerPanel
          clip={activeClip}
          keeps={keeps}
          preview={preview}
          videoRef={videoRef}
          playhead={playhead}
          isPlaying={isPlaying}
          isLooping={isLooping}
          volume={volume}
          playbackSpeed={playbackSpeed}
          brandKit={brandKit}
          onTogglePlay={togglePlay}
          onStepFrame={(delta) => seek(playhead + delta)}
          onSeek={seek}
          onToggleLoop={() => setIsLooping((l) => !l)}
          onChangeVolume={setVolume}
          onCycleSpeed={() =>
            setPlaybackSpeed((v) => (v === 1.0 ? 1.25 : v === 1.25 ? 1.5 : v === 1.5 ? 2.0 : v === 2.0 ? 0.5 : 1.0))
          }
          onChangeHudMode={(hudMode) => edit(() => ({ hudMode }))}
        />

        <DiagnosticsPanel
          clip={activeClip}
          keeps={keeps}
          onEdit={(patch) => edit(() => patch)}
          onOpenPresets={onOpenPresets}
        />
      </div>

      <TimelineEditor
        clip={activeClip}
        keeps={keeps}
        playhead={playhead}
        volume={volume}
        hasCutsOrTrim={
          activeClip.cuts.length > 0 ||
          activeClip.trimStart > 0.05 ||
          activeClip.trimEnd < activeClip.duration - 0.05
        }
        onSeek={seek}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onSetTrimIn={handleSetTrimIn}
        onSetTrimOut={handleSetTrimOut}
        onClearCutsAndTrim={handleClearCutsAndTrim}
        onDeleteSection={handleDeleteSection}
        onSilenceDetect={() => setSilenceModalOpen(true)}
        onAddSfx={() => setSfxAt(playhead)}
        onAddBroll={() => setBrollAt(playhead)}
        onRestoreCut={(id) => edit((prev) => ({ cuts: prev.cuts.filter((c) => c.id !== id) }))}
        onChangeTrim={(trimStart, trimEnd) => edit(() => ({ trimStart, trimEnd }))}
        onRemoveBroll={(id) => edit((prev) => ({ brollItems: prev.brollItems.filter((b) => b.id !== id) }))}
        onRemoveSfx={(id) => edit((prev) => ({ sfxMarkers: prev.sfxMarkers.filter((m) => m.id !== id) }))}
      />

      {/* Mounted only while open, so each one starts from the word or playhead it was opened at. */}
      {sfxAt !== null && (
        <SfxModal
          isOpen
          initialTime={+sfxAt.toFixed(2)}
          duration={activeClip.duration}
          onClose={() => setSfxAt(null)}
          onAddSfx={handleAddSfx}
        />
      )}
      {brollAt !== null && (
        <BrollModal
          isOpen
          initialTime={+brollAt.toFixed(2)}
          duration={activeClip.duration}
          onClose={() => setBrollAt(null)}
          onAddBroll={handleAddBroll}
        />
      )}
      <SilenceModal
        isOpen={silenceModalOpen}
        clipId={activeClip.id}
        onClose={() => setSilenceModalOpen(false)}
        onApplyCuts={handleApplySilenceCuts}
      />
    </div>
  );
};
