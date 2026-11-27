import React, { useMemo } from 'react';
import {
  Flame,
  Layers,
  Palette,
  Scissors,
  Search,
  Subtitles,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  ClipData,
  HighlightColor,
  TranscriptSegment,
  TranscriptWord,
} from '../../types/studio';
import { formatTimecode } from '../../utils/audioSynth';

interface TranscriptPanelProps {
  clip: ClipData;
  playhead: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  selectedWordId: string | null;
  onSelectWord: (word: TranscriptWord) => void;
  onRemoveFillers: () => void;
  onAutoHighlight: () => void;
  onChangeWordHighlight: (wordId: string, color: HighlightColor) => void;
  onInjectSfxAtWord: (word: TranscriptWord) => void;
  onInjectBrollAtWord: (word: TranscriptWord) => void;
}

const HIGHLIGHT_STYLES: Record<HighlightColor, string> = {
  yellow: 'bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40',
  emerald: 'bg-[#4edea3] text-[#003824] font-bold shadow-[0_0_12px_rgba(78,222,163,0.4)]',
  violet: 'bg-[#7c3aed] text-[#ede0ff] font-bold shadow-[0_0_10px_rgba(124,58,237,0.35)]',
  cyan: 'bg-cyan-400/25 text-cyan-200 ring-1 ring-cyan-400/40 font-semibold',
  pink: 'bg-pink-500/25 text-pink-200 ring-1 ring-pink-400/40 font-semibold',
};

export const TranscriptPanel: React.FC<TranscriptPanelProps> = ({
  clip,
  playhead,
  searchQuery,
  onSearchChange,
  selectedWordId,
  onSelectWord,
  onRemoveFillers,
  onAutoHighlight,
  onChangeWordHighlight,
  onInjectSfxAtWord,
  onInjectBrollAtWord,
}) => {
  const allWords = useMemo(
    () => clip.segments.flatMap((s) => s.words),
    [clip.segments]
  );

  const fillerCount = useMemo(
    () => allWords.filter((w) => w.isFiller).length,
    [allWords]
  );

  const selectedWord = useMemo(() => {
    if (selectedWordId) {
      const found = allWords.find((w) => w.id === selectedWordId);
      if (found) return found;
    }
    return (
      allWords.find((w) => playhead >= w.start && playhead <= w.end) ||
      allWords.find((w) => w.isHookWord) ||
      allWords[0] ||
      null
    );
  }, [selectedWordId, allWords, playhead]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const isSegmentActive = (seg: TranscriptSegment) =>
    playhead >= seg.start && playhead <= seg.end;

  return (
    <section
      aria-label="Transcript inspector"
      className="col-span-12 xl:col-span-3 flex flex-col gap-3 bg-[#1c1b1d] rounded-xl p-4 ring-1 ring-[#4a4455]/20"
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Subtitles className="w-[18px] h-[18px] text-[#d2bbff]" />
          <h2 className="font-[var(--font-display)] text-[17px] font-semibold text-[#e5e1e4]">
            Transcript
          </h2>
        </div>
        <span className="font-mono text-[11px] text-[#d2bbff] whitespace-nowrap">
          {clip.presetName}
        </span>
      </div>

      {/* Search & Word Count */}
      <div className="relative flex items-center">
        <Search className="w-4 h-4 absolute left-2.5 text-[#958da1] pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search transcript, hooks, fillers..."
          className="w-full pl-8 pr-20 py-1.5 rounded-lg bg-[#201f22] text-[#e5e1e4] placeholder:text-[#958da1] text-[12px] focus:outline-none focus:ring-1 focus:ring-[#d2bbff] focus:bg-[#2a2a2c] transition-all"
        />
        <span className="absolute right-2 px-1.5 py-0.5 rounded bg-[#353437] text-[#958da1] font-mono text-[10px] tabular-nums">
          {allWords.length} words
        </span>
      </div>

      {/* Quick Action Tools */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <button
          type="button"
          onClick={onRemoveFillers}
          disabled={fillerCount === 0}
          className={`px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] font-mono text-[11px] whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors ${
            fillerCount === 0
              ? 'text-[#958da1]/50 cursor-not-allowed'
              : 'text-[#ccc3d8] hover:text-[#e5e1e4]'
          }`}
        >
          <Scissors className="w-3 h-3 text-[#4edea3]" />
          <span>
            {fillerCount > 0 ? `Remove ${fillerCount} Fillers` : 'Fillers Clean'}
          </span>
        </button>

        <button
          type="button"
          onClick={onAutoHighlight}
          className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4] font-mono text-[11px] whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors"
        >
          <Palette className="w-3 h-3 text-[#d2bbff]" />
          <span>Auto-Highlight</span>
        </button>
      </div>

      {/* Karaoke Time-coded Word Engine */}
      <div className="flex flex-col gap-3 overflow-y-auto max-h-[580px] pr-1">
        {clip.segments.map((seg) => {
          const active = isSegmentActive(seg);
          const containsSelected = selectedWord
            ? seg.words.some((w) => w.id === selectedWord.id)
            : false;

          return (
            <div
              key={seg.id}
              className={`p-3 rounded-lg transition-all ${
                active
                  ? 'bg-[#201f22] shadow-[0_0_14px_rgba(124,58,237,0.18)] ring-1 ring-[#d2bbff]/30'
                  : 'bg-[#201f22]/60 hover:bg-[#201f22]'
              }`}
            >
              <div className="flex items-center justify-between mb-2 gap-2">
                <span
                  className={`font-mono text-[11px] flex items-center gap-1 tabular-nums ${
                    active
                      ? 'text-[#d2bbff]'
                      : seg.badgeTone === 'tertiary'
                      ? 'text-[#4edea3]'
                      : 'text-[#958da1]'
                  }`}
                >
                  {seg.badgeTone === 'tertiary' && !active && (
                    <Zap className="w-3 h-3 text-[#4edea3] shrink-0" />
                  )}
                  <span>{seg.label}</span>
                </span>

                <span
                  className={`font-mono text-[10px] px-1.5 py-0.5 rounded whitespace-nowrap ${
                    active
                      ? 'bg-[#7c3aed] text-[#ede0ff]'
                      : seg.badgeTone === 'tertiary'
                      ? 'bg-[#007650]/30 text-[#4edea3]'
                      : 'text-[#958da1]'
                  }`}
                >
                  {active ? 'Active Frame' : seg.badgeText}
                </span>
              </div>

              <p className="text-[14px] text-[#e5e1e4] leading-relaxed flex flex-wrap gap-1 items-center">
                {seg.words.map((word) => {
                  const isPlayingWord = playhead >= word.start && playhead <= word.end;
                  const isSelected = selectedWord?.id === word.id;
                  const matchesSearch =
                    normalizedQuery.length > 0 &&
                    word.text.toLowerCase().includes(normalizedQuery);

                  let wordClass =
                    'hover:bg-[#353437] px-1 py-0.5 rounded cursor-pointer transition-all';

                  if (isPlayingWord) {
                    wordClass =
                      'px-2 py-0.5 rounded-md bg-[#4edea3] text-[#003824] font-bold shadow-[0_0_12px_rgba(78,222,163,0.45)] scale-[1.03] inline-flex items-center gap-1 cursor-pointer';
                  } else if (word.highlight) {
                    wordClass = `px-1.5 py-0.5 rounded cursor-pointer transition-all ${
                      HIGHLIGHT_STYLES[word.highlight]
                    }`;
                  } else if (word.isFiller) {
                    wordClass =
                      'px-1 py-0.5 rounded cursor-pointer text-[#ffb4ab] underline decoration-dotted underline-offset-4 bg-[#93000a]/25';
                  } else if (matchesSearch) {
                    wordClass =
                      'px-1.5 py-0.5 rounded cursor-pointer bg-amber-400/30 text-amber-200 ring-1 ring-amber-300';
                  }

                  if (isSelected && !isPlayingWord) {
                    wordClass += ' ring-1 ring-[#d2bbff]';
                  }

                  return (
                    <button
                      key={word.id}
                      type="button"
                      onClick={() => onSelectWord(word)}
                      title={`Jump to ${formatTimecode(word.start)}`}
                      className={wordClass}
                    >
                      <span>{word.text}</span>
                      {isPlayingWord && word.isHookWord && (
                        <Flame className="w-3 h-3 inline shrink-0" />
                      )}
                    </button>
                  );
                })}
              </p>

              {/* Word Inspector Context Strip */}
              {containsSelected && selectedWord && (
                <div className="mt-3 bg-[#0e0e10]/85 rounded-lg p-2.5 flex flex-col gap-2 ring-1 ring-[#4a4455]/30">
                  <div className="flex items-center justify-between text-[#958da1] font-mono text-[10px] tabular-nums">
                    <span className="truncate">
                      WORD: "{selectedWord.text.toLowerCase()}" [{formatTimecode(selectedWord.start)}]
                    </span>
                    <span className="text-[#4edea3] shrink-0 ml-2">
                      {selectedWord.isHookWord
                        ? 'Hook Word #1'
                        : selectedWord.isFiller
                        ? 'Filler'
                        : 'Selected'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { key: 'yellow', cls: 'bg-amber-400', label: 'Yellow' },
                          { key: 'emerald', cls: 'bg-[#4edea3]', label: 'Emerald' },
                          { key: 'violet', cls: 'bg-[#d2bbff]', label: 'Violet' },
                        ] as const
                      ).map((swatch) => (
                        <button
                          key={swatch.key}
                          type="button"
                          onClick={() =>
                            onChangeWordHighlight(selectedWord.id, swatch.key)
                          }
                          title={`Highlight word with ${swatch.label}`}
                          aria-label={`Highlight word with ${swatch.label}`}
                          className={`w-5 h-5 rounded-full ${swatch.cls} hover:scale-110 transition-transform ${
                            selectedWord.highlight === swatch.key
                              ? 'ring-2 ring-white/80'
                              : ''
                          }`}
                        />
                      ))}
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onInjectSfxAtWord(selectedWord)}
                        className="px-2 py-1 rounded bg-[#2a2a2c] hover:bg-[#39393b] text-[#e5e1e4] font-mono text-[10px] flex items-center gap-1 whitespace-nowrap"
                      >
                        <Volume2 className="w-3 h-3 text-[#d2bbff]" />
                        <span>+SFX</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onInjectBrollAtWord(selectedWord)}
                        className="px-2 py-1 rounded bg-[#2a2a2c] hover:bg-[#39393b] text-[#e5e1e4] font-mono text-[10px] flex items-center gap-1 whitespace-nowrap"
                      >
                        <Layers className="w-3 h-3 text-[#4edea3]" />
                        <span>+B-Roll</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
