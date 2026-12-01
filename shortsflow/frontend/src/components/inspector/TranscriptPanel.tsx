import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Edit2,
  Check,
  Layers,
  Palette,
  Scissors,
  Search,
  Subtitles,
  Volume2,
  X,
} from 'lucide-react';
import {
  ClipData,
  HighlightColor,
  TranscriptSegment,
  TranscriptWord,
} from '../../types/studio';
import { formatTimecode } from '../../utils/audioSynth';
import { isWordKept, KeepRange } from '../../utils/timeline';

interface TranscriptPanelProps {
  clip: ClipData;
  keeps: KeepRange[];
  playhead: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  /** Selected word ids; the first one is the anchor for Shift+click. */
  selectedIds: string[];
  onSelectWord: (word: TranscriptWord, extend?: boolean) => void;
  onToggleCutWords: (ids: string[]) => void;
  onUpdateWordText?: (wordId: string, newText: string) => void;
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
  keeps,
  playhead,
  searchQuery,
  onSearchChange,
  selectedIds,
  onSelectWord,
  onToggleCutWords,
  onUpdateWordText,
  onRemoveFillers,
  onAutoHighlight,
  onChangeWordHighlight,
  onInjectSfxAtWord,
  onInjectBrollAtWord,
}) => {
  const [editingWordId, setEditingWordId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [searchMatchIndex, setSearchMatchIndex] = useState(0);
  const [showFillerReview, setShowFillerReview] = useState(false);

  const allWords = useMemo(
    () => clip.segments.flatMap((s) => s.words),
    [clip.segments]
  );

  const fillerWords = useMemo(
    () => allWords.filter((w) => w.isFiller && isWordKept(w, keeps)),
    [allWords, keeps]
  );

  const fillerCount = fillerWords.length;

  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedWord = allWords.find((w) => w.id === selectedIds[0]) ?? null;
  const selectionIsCut =
    selected.size > 0 && allWords.filter((w) => selected.has(w.id)).every((w) => !isWordKept(w, keeps));

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchingWords = useMemo(() => {
    if (!normalizedQuery) return [];
    return allWords.filter((w) => w.text.toLowerCase().includes(normalizedQuery));
  }, [allWords, normalizedQuery]);

  const handleNextSearchMatch = () => {
    if (matchingWords.length === 0) return;
    const nextIdx = (searchMatchIndex + 1) % matchingWords.length;
    setSearchMatchIndex(nextIdx);
    onSelectWord(matchingWords[nextIdx]);
  };

  const handlePrevSearchMatch = () => {
    if (matchingWords.length === 0) return;
    const prevIdx = (searchMatchIndex - 1 + matchingWords.length) % matchingWords.length;
    setSearchMatchIndex(prevIdx);
    onSelectWord(matchingWords[prevIdx]);
  };

  const handleStartEdit = (word: TranscriptWord) => {
    setEditingWordId(word.id);
    setEditingText(word.text);
  };

  const handleSaveEdit = (wordId: string) => {
    if (editingText.trim() && onUpdateWordText) {
      onUpdateWordText(wordId, editingText.trim());
    }
    setEditingWordId(null);
  };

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

      {/* Search & Word Count with Nav */}
      <div className="flex flex-col gap-1.5">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 absolute left-2.5 text-[#958da1] pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              onSearchChange(e.target.value);
              setSearchMatchIndex(0);
            }}
            placeholder="Search transcript..."
            className="w-full pl-8 pr-20 py-1.5 rounded-lg bg-[#201f22] text-[#e5e1e4] placeholder:text-[#958da1] text-[12px] focus:outline-none focus:ring-1 focus:ring-[#d2bbff] focus:bg-[#2a2a2c] transition-all"
          />
          {normalizedQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              className="absolute right-14 text-[#958da1] hover:text-[#e5e1e4] p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="absolute right-2 px-1.5 py-0.5 rounded bg-[#353437] text-[#958da1] font-mono text-[10px] tabular-nums">
            {allWords.length} words
          </span>
        </div>

        {/* Search match navigation strip */}
        {normalizedQuery && (
          <div className="flex items-center justify-between px-1 text-[11px] font-mono text-[#ccc3d8]">
            <span>
              {matchingWords.length > 0
                ? `${searchMatchIndex + 1} of ${matchingWords.length} matches`
                : 'No matches found'}
            </span>
            {matchingWords.length > 0 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handlePrevSearchMatch}
                  className="p-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#d2bbff]"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleNextSearchMatch}
                  className="p-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#d2bbff]"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quick Action Tools */}
      <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
        <button
          type="button"
          onClick={() => {
            if (fillerCount > 0) setShowFillerReview(!showFillerReview);
          }}
          disabled={fillerCount === 0}
          className={`px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] font-mono text-[11px] whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors ${
            fillerCount === 0
              ? 'text-[#958da1]/50 cursor-not-allowed'
              : 'text-[#ccc3d8] hover:text-[#e5e1e4]'
          }`}
        >
          <Scissors className="w-3 h-3 text-[#4edea3]" />
          <span>
            {fillerCount > 0 ? `Review ${fillerCount} fillers` : 'No fillers found'}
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

      <p className="text-[11px] text-[#958da1]">
        Click a word, Shift+click another to select a range, then cut it from the video (Delete key).
      </p>
      {allWords.length === 0 && <p className="text-[12px] text-[#ffb4ab]">This clip has no transcript.</p>}

      {/* Filler Review Popover */}
      {showFillerReview && fillerCount > 0 && (
        <div className="p-3 rounded-xl bg-[#201f22] border border-[#ffb4ab]/30 flex flex-col gap-2 animate-fade-in">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[#ffb4ab] font-medium">
              Detected {fillerCount} filler word{fillerCount > 1 ? 's' : ''}
            </span>
            <button
              type="button"
              onClick={() => setShowFillerReview(false)}
              className="text-[#958da1] hover:text-[#e5e1e4]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
            {fillerWords.map((fw) => (
              <span
                key={fw.id}
                onClick={() => onSelectWord(fw)}
                className="px-1.5 py-0.5 rounded text-[11px] font-mono bg-[#93000a]/30 text-[#ffb4ab] cursor-pointer hover:bg-[#93000a]/50"
              >
                "{fw.text}" [{formatTimecode(fw.start)}]
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              onRemoveFillers();
              setShowFillerReview(false);
            }}
            className="w-full py-1 rounded bg-[#93000a] hover:bg-[#a8000b] text-[#ffdad6] text-[11px] font-medium transition-colors"
          >
            Cut all {fillerCount} from the video
          </button>
        </div>
      )}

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
              <div
                className={`mb-2 font-mono text-[11px] tabular-nums ${active ? 'text-[#d2bbff]' : 'text-[#958da1]'}`}
              >
                {formatTimecode(seg.start)}
              </div>

              <p className="text-[14px] text-[#e5e1e4] leading-relaxed flex flex-wrap gap-1 items-center">
                {seg.words.map((word) => {
                  const isPlayingWord = playhead >= word.start && playhead <= word.end;
                  const isSelected = selected.has(word.id);
                  const isCut = !isWordKept(word, keeps);
                  const matchesSearch =
                    normalizedQuery.length > 0 &&
                    word.text.toLowerCase().includes(normalizedQuery);

                  let wordClass =
                    'hover:bg-[#353437] px-1 py-0.5 rounded cursor-pointer transition-all';

                  if (isCut) {
                    wordClass =
                      'px-1 py-0.5 rounded cursor-pointer text-[#958da1] line-through decoration-[#ffb4ab] opacity-60';
                  } else if (isPlayingWord) {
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
                      onClick={(e) => onSelectWord(word, e.shiftKey)}
                      title={`Jump to ${formatTimecode(word.start)}`}
                      className={wordClass}
                    >
                      <span>{word.text}</span>
                    </button>
                  );
                })}
              </p>

              {/* Word Inspector Context Strip */}
              {containsSelected && selectedWord && (
                <div className="mt-3 bg-[#0e0e10]/85 rounded-lg p-2.5 flex flex-col gap-2 ring-1 ring-[#4a4455]/30">
                  <button
                    type="button"
                    onClick={() => onToggleCutWords(selectedIds)}
                    className={`w-full py-1.5 rounded text-[11px] font-semibold flex items-center justify-center gap-1.5 ${
                      selectionIsCut
                        ? 'bg-[#007650] hover:bg-[#008f62] text-white'
                        : 'bg-[#93000a] hover:bg-[#a8000b] text-[#ffdad6]'
                    }`}
                  >
                    <Scissors className="w-3 h-3" />
                    {selectionIsCut ? 'Restore' : 'Cut'} {selected.size} word{selected.size > 1 ? 's' : ''}
                    {selectionIsCut ? '' : ' from video'}
                  </button>
                  <div className="flex items-center justify-between text-[#958da1] font-mono text-[10px] tabular-nums">
                    {editingWordId === selectedWord.id ? (
                      <div className="flex items-center gap-1 w-full mr-2">
                        <input
                          type="text"
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSaveEdit(selectedWord.id);
                            if (e.key === 'Escape') setEditingWordId(null);
                          }}
                          className="px-1.5 py-0.5 rounded bg-[#201f22] text-white text-[11px] font-mono border border-[#d2bbff] flex-1 focus:outline-none"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(selectedWord.id)}
                          className="p-1 rounded bg-[#7c3aed] text-white"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingWordId(null)}
                          className="p-1 rounded bg-[#353437] text-[#958da1]"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 truncate">
                        <span className="truncate">
                          WORD: "{selectedWord.text}" [{formatTimecode(selectedWord.start)}]
                        </span>
                        <button
                          type="button"
                          onClick={() => handleStartEdit(selectedWord)}
                          title="Edit word spelling"
                          className="p-0.5 text-[#958da1] hover:text-[#e5e1e4]"
                        >
                          <Edit2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      {(
                        [
                          { key: 'yellow', cls: 'bg-amber-400', label: 'Yellow' },
                          { key: 'emerald', cls: 'bg-[#4edea3]', label: 'Emerald' },
                          { key: 'violet', cls: 'bg-[#d2bbff]', label: 'Violet' },
                          { key: 'cyan', cls: 'bg-cyan-400', label: 'Cyan' },
                          { key: 'pink', cls: 'bg-pink-400', label: 'Pink' },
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
