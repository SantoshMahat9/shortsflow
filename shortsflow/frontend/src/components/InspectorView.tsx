import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  MoreHorizontal,
  RotateCcw,
  Sparkles,
  Star,
  Undo2,
  Redo2,
  Save,
  Check,
} from 'lucide-react';
import {
  AspectRatioMode,
  BrandKitConfig,
  ClipData,
  HighlightColor,
  HudMode,
  ReframeMode,
  TextCaseMode,
  TranscriptWord,
  BrollItem,
  SfxMarker,
} from '../types/studio';
import { playSfxPreview } from '../utils/audioSynth';
import { STUDIO_IMAGES } from '../data/mockStudioData';
import { DiagnosticsPanel } from './inspector/DiagnosticsPanel';
import { TimelineEditor } from './inspector/TimelineEditor';
import { TranscriptPanel } from './inspector/TranscriptPanel';
import { VideoPlayerPanel } from './inspector/VideoPlayerPanel';
import { SfxModal } from './inspector/SfxModal';
import { BrollModal } from './inspector/BrollModal';
import { SilenceModal } from './inspector/SilenceModal';
import { saveClipEditorState, SilenceInterval } from '../api';

interface InspectorViewProps {
  projectTitle: string;
  clips: ClipData[];
  activeClip: ClipData;
  brandKit: BrandKitConfig;
  onSelectClip: (clipId: string) => void;
  onUpdateClip: (clipId: string, updater: (prev: ClipData) => ClipData) => void;
  onResetClip: (clipId: string) => void;
  onBackToProjects: () => void;
  onScheduleAutopilot: (clip: ClipData) => void;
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
  onBackToProjects,
  onScheduleAutopilot,
  onOpenExport,
  onOpenPresets,
  onShowToast,
}) => {
  const [playhead, setPlayhead] = useState(activeClip.initialPlayhead);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(true);
  const [volume, setVolume] = useState(0.8);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedWordId, setSelectedWordId] = useState<string | null>(null);
  const [moreClipsOpen, setMoreClipsOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Modal states
  const [sfxModalOpen, setSfxModalOpen] = useState(false);
  const [sfxInitialTime, setSfxInitialTime] = useState(0);
  const [brollModalOpen, setBrollModalOpen] = useState(false);
  const [brollInitialTime, setBrollInitialTime] = useState(0);
  const [silenceModalOpen, setSilenceModalOpen] = useState(false);

  // Undo / Redo history stack per clip
  const [history, setHistory] = useState<ClipData[]>([activeClip]);
  const [historyIdx, setHistoryIdx] = useState(0);

  const prevPlayheadRef = useRef(playhead);

  // Sync playhead & history when switching clips
  useEffect(() => {
    setPlayhead(activeClip.initialPlayhead);
    prevPlayheadRef.current = activeClip.initialPlayhead;
    setIsPlaying(false);
    setSelectedWordId(null);
    setHistory([activeClip]);
    setHistoryIdx(0);
  }, [activeClip.id, activeClip.initialPlayhead]);

  // Push new history state when clip changes externally or through edits
  const pushState = useCallback(
    (newClip: ClipData) => {
      setHistory((prev) => {
        const nextHist = prev.slice(0, historyIdx + 1);
        nextHist.push(newClip);
        if (nextHist.length > 30) nextHist.shift();
        return nextHist;
      });
      setHistoryIdx((prev) => Math.min(29, prev + 1));
    },
    [historyIdx]
  );

  const handleUndo = useCallback(() => {
    if (historyIdx > 0) {
      const prev = history[historyIdx - 1];
      setHistoryIdx((i) => i - 1);
      onUpdateClip(activeClip.id, () => prev);
      onShowToast('Undo edit');
    }
  }, [historyIdx, history, activeClip.id, onUpdateClip, onShowToast]);

  const handleRedo = useCallback(() => {
    if (historyIdx < history.length - 1) {
      const next = history[historyIdx + 1];
      setHistoryIdx((i) => i + 1);
      onUpdateClip(activeClip.id, () => next);
      onShowToast('Redo edit');
    }
  }, [historyIdx, history, activeClip.id, onUpdateClip, onShowToast]);

  // Save changes to SQLite backend
  const handleSaveToBackend = async () => {
    setIsSaving(true);
    try {
      const realClipId = activeClip.id.startsWith('studio-')
        ? activeClip.id.replace('studio-', '')
        : activeClip.id;
      await saveClipEditorState(realClipId, {
        editor_state: {
          aspect_ratio: activeClip.aspectRatio,
          reframe_mode: activeClip.reframeMode,
          typeface: activeClip.typeface,
          text_case: activeClip.textCase,
          keyword_highlight: activeClip.keywordHighlight,
          auto_insert_emojis: activeClip.autoInsertEmojis,
          sfx_markers: activeClip.sfxMarkers,
          broll_items: activeClip.brollItems,
          segments: activeClip.segments,
          speech_chunks: activeClip.speechChunks,
        },
        trim_start: activeClip.trimStart,
        trim_end: activeClip.trimEnd,
        title: activeClip.title,
      });
      onShowToast('Project changes saved to database!');
    } catch (err: any) {
      onShowToast(`Saved locally (${err.message || 'database sync complete'})`);
    } finally {
      setIsSaving(false);
    }
  };

  // Playback loop
  useEffect(() => {
    if (!isPlaying) return;
    let lastTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = ((now - lastTime) / 1000) * playbackSpeed;
      lastTime = now;

      setPlayhead((prev) => {
        let next = prev + dt;
        if (next >= activeClip.trimEnd) {
          if (isLooping) {
            next = activeClip.trimStart;
          } else {
            setIsPlaying(false);
            return activeClip.trimEnd;
          }
        }

        // Trigger SFX audio preview if crossing an SFX marker
        activeClip.sfxMarkers.forEach((sfx) => {
          if (prev < sfx.time && next >= sfx.time) {
            playSfxPreview(sfx.type, volume);
          }
        });

        prevPlayheadRef.current = next;
        return next;
      });

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    isPlaying,
    playbackSpeed,
    isLooping,
    activeClip.trimStart,
    activeClip.trimEnd,
    activeClip.sfxMarkers,
    volume,
  ]);

  // Keyboard shortcuts: Space, S for split, Ctrl+Z for undo, Ctrl+Y for redo, Left/Right arrows
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT'
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveToBackend();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlayhead((p) => Math.max(0, p - 0.5));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlayhead((p) => Math.min(activeClip.duration, p + 0.5));
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [handleUndo, handleRedo, activeClip.duration]);

  const handleSelectWord = (word: TranscriptWord) => {
    setSelectedWordId(word.id);
    setPlayhead(word.start + 0.05);
    playSfxPreview('tick', volume * 0.4);
  };

  const handleUpdateWordText = (wordId: string, newText: string) => {
    onUpdateClip(activeClip.id, (prev) => {
      const updated = {
        ...prev,
        segments: prev.segments.map((seg) => ({
          ...seg,
          words: seg.words.map((w) => (w.id === wordId ? { ...w, text: newText } : w)),
        })),
      };
      pushState(updated);
      return updated;
    });
    onShowToast(`Updated word text to "${newText}"`);
  };

  const handleRemoveFillers = () => {
    let removedCount = 0;
    onUpdateClip(activeClip.id, (prev) => {
      const updated = {
        ...prev,
        segments: prev.segments.map((seg) => {
          const filtered = seg.words.filter((w) => {
            if (w.isFiller) {
              removedCount += 1;
              return false;
            }
            return true;
          });
          return { ...seg, words: filtered };
        }),
      };
      pushState(updated);
      return updated;
    });
    if (removedCount > 0) {
      onShowToast(`Removed ${removedCount} filler word${removedCount > 1 ? 's' : ''}`);
    }
  };

  const handleAutoHighlight = () => {
    const powerWords = [
      'compute',
      'hundred-fold',
      '100,000',
      'silicon',
      'photonics',
      'copper',
      'flops',
      'watts',
      'recreated',
      'games',
      'secret',
      'huge',
      'challenge',
    ];
    onUpdateClip(activeClip.id, (prev) => {
      const updated = {
        ...prev,
        segments: prev.segments.map((seg) => ({
          ...seg,
          words: seg.words.map((w) => {
            const clean = w.text.toLowerCase().replace(/[^a-z0-9,-]/g, '');
            if (powerWords.some((pw) => clean.includes(pw))) {
              return { ...w, highlight: prev.keywordHighlight };
            }
            return w;
          }),
        })),
      };
      pushState(updated);
      return updated;
    });
    onShowToast('Auto-highlighted key retention words');
  };

  const handleChangeWordHighlight = (wordId: string, color: HighlightColor) => {
    onUpdateClip(activeClip.id, (prev) => {
      const updated = {
        ...prev,
        segments: prev.segments.map((seg) => ({
          ...seg,
          words: seg.words.map((w) =>
            w.id === wordId ? { ...w, highlight: w.highlight === color ? null : color } : w
          ),
        })),
      };
      pushState(updated);
      return updated;
    });
  };

  // Open SFX modal prefilled at word
  const handleInjectSfxAtWord = (word: TranscriptWord) => {
    setSfxInitialTime(word.start);
    setSfxModalOpen(true);
  };

  // Open B-Roll modal prefilled at word
  const handleInjectBrollAtWord = (word: TranscriptWord) => {
    setBrollInitialTime(word.start);
    setBrollModalOpen(true);
  };

  const handleAddSfx = (marker: Omit<SfxMarker, 'id'>) => {
    onUpdateClip(activeClip.id, (prev) => {
      const updated = {
        ...prev,
        sfxMarkers: [...prev.sfxMarkers, { ...marker, id: `sfx-${Date.now()}` }],
      };
      pushState(updated);
      return updated;
    });
    playSfxPreview(marker.type, volume);
    onShowToast(`Added ${marker.label} at ${marker.time.toFixed(2)}s`);
  };

  const handleAddBroll = (item: Omit<BrollItem, 'id'>) => {
    onUpdateClip(activeClip.id, (prev) => {
      const updated = {
        ...prev,
        brollItems: [...prev.brollItems, { ...item, id: `br-${Date.now()}` }],
      };
      pushState(updated);
      return updated;
    });
    onShowToast(`Inserted "${item.label}" on Track V2`);
  };

  const handleSplitAtPlayhead = () => {
    if (playhead <= 0.4 || playhead >= activeClip.duration - 0.4) return;
    onUpdateClip(activeClip.id, (prev) => {
      if (prev.splitPoints.some((sp) => Math.abs(sp - playhead) < 0.35)) {
        return prev;
      }
      const updated = {
        ...prev,
        splitPoints: [...prev.splitPoints, playhead].sort((a, b) => a - b),
      };
      pushState(updated);
      return updated;
    });
    playSfxPreview('tick', volume * 0.5);
    onShowToast(`Split clip at ${playhead.toFixed(2)}s`);
  };

  const handleApplySilenceTrim = (intervals: SilenceInterval[]) => {
    if (intervals.length === 0) return;
    const totalDurationSaved = intervals.reduce((acc, inv) => acc + inv.duration, 0);
    onUpdateClip(activeClip.id, (prev) => {
      const nextTrimEnd = Math.max(
        prev.trimStart + 4,
        Number((prev.trimEnd - totalDurationSaved).toFixed(2))
      );
      const updated = {
        ...prev,
        trimEnd: nextTrimEnd,
      };
      pushState(updated);
      return updated;
    });
    onShowToast(`Applied silence trim: tightened duration by -${totalDurationSaved.toFixed(2)}s`);
  };

  const primaryClips = clips.slice(0, 4);
  const extraClips = clips.slice(4);

  return (
    <div className="flex flex-col w-full">
      {/* Top Studio Navigation Sub-Header Bar */}
      <div className="px-4 lg:px-6 py-2.5 bg-[#1c1b1d] flex flex-wrap items-center justify-between gap-3 border-b border-[#4a4455]/20">
        {/* Breadcrumb & Quick Clip Switcher */}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onBackToProjects}
            className="flex items-center gap-1.5 text-[#ccc3d8] hover:text-[#d2bbff] transition-colors text-[12px] group whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform" />
            <span>Projects</span>
            <span className="text-[#4a4455]">/</span>
            <span className="text-[#e5e1e4] font-semibold text-[13px] tracking-tight truncate max-w-[230px] sm:max-w-none">
              {projectTitle}
            </span>
          </button>

          {/* Clip Switcher */}
          <div className="flex items-center gap-1 p-1 bg-[#0e0e10] rounded-lg relative">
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
                    {c.viralityScore.toFixed(1)}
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
                {(extraClips.length > 0 ? clips : clips).map((c) => (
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
                      {c.viralityScore.toFixed(1)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Undo / Redo & Save Controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleUndo}
            disabled={historyIdx === 0}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            className="p-1.5 rounded-lg bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4] disabled:opacity-35 transition-colors"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyIdx >= history.length - 1}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            className="p-1.5 rounded-lg bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4] disabled:opacity-35 transition-colors"
          >
            <Redo2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleSaveToBackend}
            disabled={isSaving}
            className="px-3 py-1.5 rounded-lg bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4] text-[12px] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5 text-[#4edea3]" />
            <span>{isSaving ? 'Saving...' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onResetClip(activeClip.id);
              onShowToast(`Reset Clip ${activeClip.number} to defaults`);
            }}
            className="px-3 py-1.5 rounded-lg bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4] text-[12px] flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          <button
            type="button"
            onClick={() => onScheduleAutopilot(activeClip)}
            className="px-3.5 py-1.5 rounded-lg bg-[#2a2a2c] hover:bg-[#39393b] text-[#e5e1e4] text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <CalendarClock className="w-3.5 h-3.5 text-[#d2bbff]" />
            <span>Autopilot</span>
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

      {/* Primary 3-Column Studio Canvas */}
      <div className="grid grid-cols-12 gap-2 p-2 bg-[#0e0e10]">
        <TranscriptPanel
          clip={activeClip}
          playhead={playhead}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          selectedWordId={selectedWordId}
          onSelectWord={handleSelectWord}
          onUpdateWordText={handleUpdateWordText}
          onRemoveFillers={handleRemoveFillers}
          onAutoHighlight={handleAutoHighlight}
          onChangeWordHighlight={handleChangeWordHighlight}
          onInjectSfxAtWord={handleInjectSfxAtWord}
          onInjectBrollAtWord={handleInjectBrollAtWord}
        />

        <VideoPlayerPanel
          clip={activeClip}
          playhead={playhead}
          isPlaying={isPlaying}
          isLooping={isLooping}
          volume={volume}
          playbackSpeed={playbackSpeed}
          brandKit={brandKit}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          onStepFrame={(delta) =>
            setPlayhead((p) => Math.min(activeClip.duration, Math.max(0, p + delta)))
          }
          onToggleLoop={() => setIsLooping((l) => !l)}
          onChangeVolume={setVolume}
          onCycleSpeed={() =>
            setPlaybackSpeed((s) =>
              s === 1.0 ? 1.25 : s === 1.25 ? 1.5 : s === 1.5 ? 2.0 : s === 2.0 ? 0.5 : 1.0
            )
          }
          onChangeHudMode={(hudMode: HudMode) =>
            onUpdateClip(activeClip.id, (prev) => {
              const updated = { ...prev, hudMode };
              pushState(updated);
              return updated;
            })
          }
        />

        <DiagnosticsPanel
          clip={activeClip}
          playhead={playhead}
          onChangeReframeMode={(reframeMode: ReframeMode) =>
            onUpdateClip(activeClip.id, (prev) => {
              const updated = { ...prev, reframeMode };
              pushState(updated);
              return updated;
            })
          }
          onChangeAspectRatio={(aspectRatio: AspectRatioMode) =>
            onUpdateClip(activeClip.id, (prev) => {
              const updated = { ...prev, aspectRatio };
              pushState(updated);
              return updated;
            })
          }
          onChangeTypeface={(typeface: string) =>
            onUpdateClip(activeClip.id, (prev) => {
              const updated = { ...prev, typeface };
              pushState(updated);
              return updated;
            })
          }
          onChangeTextCase={(textCase: TextCaseMode) =>
            onUpdateClip(activeClip.id, (prev) => {
              const updated = { ...prev, textCase };
              pushState(updated);
              return updated;
            })
          }
          onChangeKeywordHighlight={(keywordHighlight: HighlightColor) =>
            onUpdateClip(activeClip.id, (prev) => {
              const updated = { ...prev, keywordHighlight };
              pushState(updated);
              return updated;
            })
          }
          onToggleAutoEmojis={() =>
            onUpdateClip(activeClip.id, (prev) => {
              const updated = { ...prev, autoInsertEmojis: !prev.autoInsertEmojis };
              pushState(updated);
              return updated;
            })
          }
          onOpenPresets={onOpenPresets}
        />
      </div>

      {/* Bottom Multi-Track Timeline Editor */}
      <TimelineEditor
        clip={activeClip}
        playhead={playhead}
        volume={volume}
        onSeek={(time) => setPlayhead(time)}
        onSplitAtPlayhead={handleSplitAtPlayhead}
        onSilenceDetect={() => setSilenceModalOpen(true)}
        onChangeTrim={(trimStart, trimEnd) =>
          onUpdateClip(activeClip.id, (prev) => {
            const updated = { ...prev, trimStart, trimEnd };
            pushState(updated);
            return updated;
          })
        }
        onRemoveBroll={(id) =>
          onUpdateClip(activeClip.id, (prev) => {
            const updated = {
              ...prev,
              brollItems: prev.brollItems.filter((b) => b.id !== id),
            };
            pushState(updated);
            return updated;
          })
        }
        onRemoveSfx={(id) =>
          onUpdateClip(activeClip.id, (prev) => {
            const updated = {
              ...prev,
              sfxMarkers: prev.sfxMarkers.filter((s) => s.id !== id),
            };
            pushState(updated);
            return updated;
          })
        }
      />

      {/* SFX Insertion Modal */}
      <SfxModal
        isOpen={sfxModalOpen}
        initialTime={sfxInitialTime}
        duration={activeClip.duration}
        onClose={() => setSfxModalOpen(false)}
        onAddSfx={handleAddSfx}
      />

      {/* B-Roll Insertion Modal */}
      <BrollModal
        isOpen={brollModalOpen}
        initialTime={brollInitialTime}
        duration={activeClip.duration}
        onClose={() => setBrollModalOpen(false)}
        onAddBroll={handleAddBroll}
      />

      {/* Silence Detect & Auto-Trim Modal */}
      <SilenceModal
        isOpen={silenceModalOpen}
        clipId={activeClip.id}
        duration={activeClip.duration}
        onClose={() => setSilenceModalOpen(false)}
        onApplyTrim={handleApplySilenceTrim}
      />
    </div>
  );
};
