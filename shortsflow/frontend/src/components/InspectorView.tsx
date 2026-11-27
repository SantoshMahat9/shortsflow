import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  MoreHorizontal,
  RotateCcw,
  Sparkles,
  Star,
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
} from '../types/studio';
import { playSfxPreview } from '../utils/audioSynth';
import { STUDIO_IMAGES } from '../data/mockStudioData';
import { DiagnosticsPanel } from './inspector/DiagnosticsPanel';
import { TimelineEditor } from './inspector/TimelineEditor';
import { TranscriptPanel } from './inspector/TranscriptPanel';
import { VideoPlayerPanel } from './inspector/VideoPlayerPanel';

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

  const prevPlayheadRef = useRef(playhead);

  // Sync playhead when switching clips
  useEffect(() => {
    setPlayhead(activeClip.initialPlayhead);
    prevPlayheadRef.current = activeClip.initialPlayhead;
    setIsPlaying(false);
    setSelectedWordId(null);
  }, [activeClip.id, activeClip.initialPlayhead]);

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

  // Keyboard shortcuts: Space for play/pause, S for split at playhead
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey) {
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
  });

  const handleSelectWord = (word: TranscriptWord) => {
    setSelectedWordId(word.id);
    setPlayhead(word.start + 0.05);
    playSfxPreview('tick', volume * 0.4);
  };

  const handleRemoveFillers = () => {
    let removedCount = 0;
    onUpdateClip(activeClip.id, (prev) => ({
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
    }));
    if (removedCount > 0) {
      onShowToast(`Removed ${removedCount} filler word${removedCount > 1 ? 's' : ''} and tightened pacing`);
    }
  };

  const handleAutoHighlight = () => {
    const powerWords = ['compute', 'hundred-fold', '100,000', 'silicon', 'photonics', 'copper', 'flops', 'watts'];
    onUpdateClip(activeClip.id, (prev) => ({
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
    }));
    onShowToast('Auto-highlighted key retention words across transcript');
  };

  const handleChangeWordHighlight = (wordId: string, color: HighlightColor) => {
    onUpdateClip(activeClip.id, (prev) => ({
      ...prev,
      segments: prev.segments.map((seg) => ({
        ...seg,
        words: seg.words.map((w) =>
          w.id === wordId
            ? { ...w, highlight: w.highlight === color ? null : color }
            : w
        ),
      })),
    }));
  };

  const handleInjectSfxAtWord = (word: TranscriptWord) => {
    const nextType = activeClip.sfxMarkers.length % 2 === 0 ? 'whoosh' : 'boom';
    const nextLabel = nextType === 'boom' ? 'Sub Boom Hit' : 'Cinematic Whoosh';
    onUpdateClip(activeClip.id, (prev) => ({
      ...prev,
      sfxMarkers: [
        ...prev.sfxMarkers,
        {
          id: `sfx-${Date.now()}`,
          label: nextLabel,
          time: word.start,
          type: nextType,
        },
      ],
    }));
    playSfxPreview(nextType, volume);
    onShowToast(`Added ${nextLabel} at ${word.start.toFixed(2)}s`);
  };

  const handleInjectBrollAtWord = (word: TranscriptWord) => {
    const useGpu = activeClip.brollItems.length % 2 === 1;
    const label = useGpu ? 'GPU Micro-die' : 'Server Rack 4K';
    onUpdateClip(activeClip.id, (prev) => ({
      ...prev,
      brollItems: [
        ...prev.brollItems,
        {
          id: `br-${Date.now()}`,
          label,
          icon: useGpu ? 'memory' : 'layers',
          start: word.start,
          duration: 2.6,
          imageUrl: useGpu ? STUDIO_IMAGES.brollGpu : STUDIO_IMAGES.brollServer,
        },
      ],
    }));
    onShowToast(`Inserted ${label} B-Roll on Track V2`);
  };

  const handleSplitAtPlayhead = () => {
    if (playhead <= 0.4 || playhead >= activeClip.duration - 0.4) return;
    onUpdateClip(activeClip.id, (prev) => {
      if (prev.splitPoints.some((sp) => Math.abs(sp - playhead) < 0.35)) {
        return prev;
      }
      return {
        ...prev,
        splitPoints: [...prev.splitPoints, playhead].sort((a, b) => a - b),
      };
    });
    playSfxPreview('tick', volume * 0.5);
    onShowToast(`Split clip at ${playhead.toFixed(2)}s`);
  };

  const handleSilenceDetect = () => {
    onUpdateClip(activeClip.id, (prev) => {
      const nextTrimEnd = Math.max(prev.trimStart + 6, Number((prev.trimEnd - 0.8).toFixed(2)));
      return {
        ...prev,
        trimEnd: nextTrimEnd,
        speechChunks: prev.speechChunks.map((sc, idx) =>
          idx === 1 && !sc.gapBefore ? { ...sc, gapBefore: 0.8 } : sc
        ),
      };
    });
    onShowToast('Detected & trimmed 0.8s of dead-air silence');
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

        {/* Center Virality Summary */}
        <div className="hidden 2xl:flex items-center gap-2 text-[12px] text-[#4edea3] whitespace-nowrap">
          <Star className="w-4 h-4 fill-current shrink-0" />
          <span className="font-mono font-semibold tabular-nums">
            {activeClip.viralityScore.toFixed(1)} Virality Score
          </span>
          <span className="text-[#958da1]" aria-hidden="true">
            ·
          </span>
          <span className="text-[#76ffc2] text-[12px]">{activeClip.hookRankLabel}</span>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onResetClip(activeClip.id);
              onShowToast(`Reset Clip ${activeClip.number} to AI optimal defaults`);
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
            <span>Export 4K ({activeClip.aspectRatio})</span>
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
            onUpdateClip(activeClip.id, (prev) => ({ ...prev, hudMode }))
          }
        />

        <DiagnosticsPanel
          clip={activeClip}
          playhead={playhead}
          onChangeReframeMode={(reframeMode: ReframeMode) =>
            onUpdateClip(activeClip.id, (prev) => ({ ...prev, reframeMode }))
          }
          onChangeAspectRatio={(aspectRatio: AspectRatioMode) =>
            onUpdateClip(activeClip.id, (prev) => ({ ...prev, aspectRatio }))
          }
          onChangeTypeface={(typeface: string) =>
            onUpdateClip(activeClip.id, (prev) => ({ ...prev, typeface }))
          }
          onChangeTextCase={(textCase: TextCaseMode) =>
            onUpdateClip(activeClip.id, (prev) => ({ ...prev, textCase }))
          }
          onChangeKeywordHighlight={(keywordHighlight: HighlightColor) =>
            onUpdateClip(activeClip.id, (prev) => ({ ...prev, keywordHighlight }))
          }
          onToggleAutoEmojis={() =>
            onUpdateClip(activeClip.id, (prev) => ({
              ...prev,
              autoInsertEmojis: !prev.autoInsertEmojis,
            }))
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
        onSilenceDetect={handleSilenceDetect}
        onChangeTrim={(trimStart, trimEnd) =>
          onUpdateClip(activeClip.id, (prev) => ({ ...prev, trimStart, trimEnd }))
        }
        onRemoveBroll={(id) =>
          onUpdateClip(activeClip.id, (prev) => ({
            ...prev,
            brollItems: prev.brollItems.filter((b) => b.id !== id),
          }))
        }
        onRemoveSfx={(id) =>
          onUpdateClip(activeClip.id, (prev) => ({
            ...prev,
            sfxMarkers: prev.sfxMarkers.filter((s) => s.id !== id),
          }))
        }
      />
    </div>
  );
};
