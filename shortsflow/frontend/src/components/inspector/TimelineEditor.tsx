import React, { useMemo, useRef, useState } from 'react';
import {
  AudioWaveform,
  Layers,
  MessageSquare,
  RotateCcw,
  Scissors,
  Sparkles,
  Trash2,
  Video,
  Volume2,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ClipData } from '../../types/studio';
import { formatShortRulerTime, formatTimecode, playSfxPreview } from '../../utils/audioSynth';
import { editedDuration, isWordKept, KeepRange } from '../../utils/timeline';

interface TimelineEditorProps {
  clip: ClipData;
  keeps: KeepRange[];
  playhead: number;
  volume: number;
  hasCutsOrTrim?: boolean;
  onSeek: (time: number) => void;
  onSplitAtPlayhead: () => void;
  onSetTrimIn: () => void;
  onSetTrimOut: () => void;
  onClearCutsAndTrim: () => void;
  onDeleteSection: () => void;
  onSilenceDetect: () => void;
  onAddSfx: () => void;
  onAddBroll: () => void;
  onRestoreCut: (id: string) => void;
  onChangeTrim: (trimStart: number, trimEnd: number) => void;
  onRemoveBroll: (id: string) => void;
  onRemoveSfx: (id: string) => void;
}

/** Canvas padding (12px) + track label (180px); the right edge only has the padding. */
const TRACK_LEFT = 192;
const TRACK_SIDES = 204;

export const TimelineEditor: React.FC<TimelineEditorProps> = ({
  clip,
  keeps,
  playhead,
  volume,
  hasCutsOrTrim = false,
  onSeek,
  onSplitAtPlayhead,
  onSetTrimIn,
  onSetTrimOut,
  onClearCutsAndTrim,
  onDeleteSection,
  onSilenceDetect,
  onAddSfx,
  onAddBroll,
  onRestoreCut,
  onChangeTrim,
  onRemoveBroll,
  onRemoveSfx,
}) => {
  const [zoom, setZoom] = useState(100);
  const trackContainerRef = useRef<HTMLDivElement>(null);
  const scrubbingRef = useRef(false);
  const draggingTrimRef = useRef<'start' | 'end' | null>(null);

  const timeFromClientX = (clientX: number) => {
    if (!trackContainerRef.current) return playhead;
    const rect = trackContainerRef.current.getBoundingClientRect();
    const usableWidth = Math.max(80, rect.width - TRACK_SIDES);
    const relX = Math.min(usableWidth, Math.max(0, clientX - rect.left - TRACK_LEFT));
    return (relX / usableWidth) * clip.duration;
  };

  const capturePointer = (pointerId: number) => {
    try {
      trackContainerRef.current?.setPointerCapture(pointerId);
    } catch {
      // Ignore synthetic events without an active pointer.
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    scrubbingRef.current = true;
    capturePointer(e.pointerId);
    onSeek(timeFromClientX(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTrimRef.current) {
      const t = timeFromClientX(e.clientX);
      if (draggingTrimRef.current === 'start') {
        const nextStart = +Math.max(0, Math.min(t, clip.trimEnd - 1)).toFixed(2);
        onChangeTrim(nextStart, clip.trimEnd);
        onSeek(nextStart);
      } else {
        const nextEnd = +Math.min(clip.duration, Math.max(t, clip.trimStart + 1)).toFixed(2);
        onChangeTrim(clip.trimStart, nextEnd);
        onSeek(nextEnd);
      }
      return;
    }
    if (scrubbingRef.current) {
      onSeek(timeFromClientX(e.clientX));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    scrubbingRef.current = false;
    draggingTrimRef.current = null;
    try {
      if (trackContainerRef.current?.hasPointerCapture(e.pointerId)) {
        trackContainerRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if pointer capture is already released.
    }
  };

  const rulerTicks = useMemo(() => {
    const count = 8;
    return Array.from({ length: count }, (_, idx) => (idx / (count - 1)) * clip.duration);
  }, [clip.duration]);

  const pct = (time: number) => `${Math.min(100, Math.max(0, (time / clip.duration) * 100))}%`;

  const trimStartPct = (clip.trimStart / clip.duration) * 100;
  const trimEndPct = (clip.trimEnd / clip.duration) * 100;

  return (
    <section
      aria-label="Multi-track timeline editor"
      className="w-full bg-[#1c1b1d] px-4 py-3 flex flex-col gap-2 border-t border-[#4a4455]/25"
    >
      {/* Utility Bar & Zoom */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSplitAtPlayhead}
            className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#e5e1e4] font-mono text-[11px] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Scissors className="w-3.5 h-3.5 text-[#d2bbff]" />
            <span>Split (S)</span>
          </button>

          <button
            type="button"
            onClick={onSetTrimIn}
            title="Trim clip start to current playhead (I)"
            className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#e5e1e4] font-mono text-[11px] flex items-center gap-1 transition-colors whitespace-nowrap"
          >
            <span className="text-[#4edea3] font-bold">[</span>
            <span>Set In (I)</span>
          </button>

          <button
            type="button"
            onClick={onSetTrimOut}
            title="Trim clip end to current playhead (O)"
            className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#e5e1e4] font-mono text-[11px] flex items-center gap-1 transition-colors whitespace-nowrap"
          >
            <span>Set Out (O)</span>
            <span className="text-[#4edea3] font-bold">]</span>
          </button>

          <button
            type="button"
            onClick={onSilenceDetect}
            className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#e5e1e4] font-mono text-[11px] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <AudioWaveform className="w-3.5 h-3.5 text-[#4edea3]" />
            <span>Remove silences</span>
          </button>

          <button
            type="button"
            onClick={onDeleteSection}
            title="Cut the part between the split points around the playhead"
            className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#e5e1e4] font-mono text-[11px] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5 text-[#ffb4ab]" />
            <span>Delete section</span>
          </button>

          <button
            type="button"
            onClick={onAddSfx}
            className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#e5e1e4] font-mono text-[11px] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Volume2 className="w-3.5 h-3.5 text-[#bea8ff]" />
            <span>Add SFX</span>
          </button>

          <button
            type="button"
            onClick={onAddBroll}
            className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#e5e1e4] font-mono text-[11px] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Layers className="w-3.5 h-3.5 text-amber-400" />
            <span>Add B-roll</span>
          </button>

          {hasCutsOrTrim && (
            <button
              type="button"
              onClick={onClearCutsAndTrim}
              title="Remove all cuts and reset trim handles"
              className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#ffb4ab] font-mono text-[11px] flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Restore cuts</span>
            </button>
          )}

          <div className="hidden sm:block h-4 w-px bg-[#353437]" />

          <span className="font-mono text-[11px] text-[#958da1] tabular-nums">
            {editedDuration(keeps).toFixed(1)}s kept · In {clip.trimStart.toFixed(1)}s – Out {clip.trimEnd.toFixed(1)}s
          </span>
        </div>

        {/* Zoom Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(75, z - 25))}
            aria-label="Zoom out timeline"
            className="p-1 rounded text-[#958da1] hover:text-[#e5e1e4]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            min={75}
            max={175}
            step={25}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            aria-label="Timeline zoom"
            className="w-20 accent-[#d2bbff] h-1 cursor-pointer"
          />
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(175, z + 25))}
            aria-label="Zoom in timeline"
            className="p-1 rounded text-[#958da1] hover:text-[#e5e1e4]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-[11px] text-[#ccc3d8] tabular-nums w-16 text-right">
            {zoom}% Zoom
          </span>
        </div>
      </div>

      {/* Scrollable Timeline Canvas */}
      <div className="w-full overflow-x-auto">
        <div
          ref={trackContainerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          style={{ minWidth: `max(760px, ${zoom}%)` }} // phones scroll the timeline sideways
          className="relative w-full bg-[#0e0e10] rounded-xl p-3 flex flex-col gap-2 select-none cursor-pointer touch-none"
        >
          {/* Timecode Ruler */}
          <div className="relative h-5 flex items-end justify-between font-mono text-[9px] text-[#958da1] pl-[180px] border-b border-[#353437]/60 pb-1 tabular-nums">
            {rulerTicks.map((tick, idx) => (
              <span key={idx}>
                {formatShortRulerTime(tick)}
              </span>
            ))}
          </div>

          {/* Playhead Needle */}
          <div
            className="absolute top-2 bottom-2 w-0.5 bg-[#e8ddff] z-30 pointer-events-none shadow-[0_0_10px_rgba(206,189,255,0.85)]"
            style={{
              left: `calc(${TRACK_LEFT}px + (100% - ${TRACK_SIDES}px) * ${Math.min(
                1,
                Math.max(0, playhead / clip.duration)
              )})`,
            }}
          >
            <div className="absolute -top-1 -left-[5px] w-3 h-3 bg-[#e8ddff] rotate-45 rounded-[1px] shadow-md" />
            <div className="absolute top-3 left-1.5 px-1.5 py-0.5 rounded bg-[#4f319c] text-[#bea8ff] font-mono text-[9px] whitespace-nowrap tabular-nums">
              {formatTimecode(playhead)}
            </div>
          </div>

          {/* TRACK 1: V1 Master Video */}
          <div className="relative w-full h-11 bg-[#201f22] rounded-lg flex items-center overflow-hidden">
            <div className="w-[180px] shrink-0 h-full px-2.5 flex items-center gap-1.5 bg-[#0e0e10]/85 border-r border-[#353437]/60 font-mono text-[10px] text-[#ccc3d8] z-10">
              <Video className="w-3.5 h-3.5 text-[#d2bbff] shrink-0" />
              <span className="truncate">V1 · Master Video</span>
            </div>

            <div className="relative flex-1 h-full flex items-center">
              {/* Trimmed-out regions */}
              {trimStartPct > 0.2 && (
                <div
                  style={{ left: 0, width: `${trimStartPct}%` }}
                  className="absolute top-0 bottom-0 bg-black/70 pointer-events-none z-10 border-r border-[#d2bbff]/40"
                />
              )}
              {trimEndPct < 99.8 && (
                <div
                  style={{ left: `${trimEndPct}%`, width: `${Math.max(0, 100 - trimEndPct)}%` }}
                  className="absolute top-0 bottom-0 bg-black/70 pointer-events-none z-10 border-l border-[#d2bbff]/40"
                />
              )}

              {/* Filmstrip */}
              <div
                className="relative h-9 rounded bg-[#2a2a2c] overflow-hidden flex items-center gap-0.5 px-1"
                style={{
                  marginLeft: `${trimStartPct}%`,
                  width: `${Math.max(1, trimEndPct - trimStartPct)}%`,
                }}
              >
                {clip.thumbnailUrl &&
                  Array.from({ length: 8 }, (_, idx) => (
                    <img
                      key={idx}
                      src={clip.thumbnailUrl}
                      alt=""
                      draggable={false}
                      className="h-7 flex-1 min-w-0 rounded-sm object-cover opacity-60"
                    />
                  ))}

                {/* Start Trim Handle */}
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggingTrimRef.current = 'start';
                    capturePointer(e.pointerId);
                  }}
                  title="Drag to trim start"
                  className="absolute left-0 top-0 bottom-0 w-3 touch-none bg-[#d2bbff] cursor-ew-resize flex items-center justify-center z-20"
                >
                  <div className="w-0.5 h-4 bg-[#0e0e10] rounded-full" />
                </div>

                {/* End Trim Handle */}
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggingTrimRef.current = 'end';
                    capturePointer(e.pointerId);
                  }}
                  title="Drag to trim end"
                  className="absolute right-0 top-0 bottom-0 w-3 touch-none bg-[#d2bbff] cursor-ew-resize flex items-center justify-center z-20"
                >
                  <div className="w-0.5 h-4 bg-[#0e0e10] rounded-full" />
                </div>
              </div>

              {/* Removed sections: click one to bring it back */}
              {clip.cuts.map((cut) => (
                <button
                  key={cut.id}
                  type="button"
                  onClick={() => onRestoreCut(cut.id)}
                  title={`${cut.reason} cut, ${(cut.end - cut.start).toFixed(2)}s. Click to restore.`}
                  aria-label={`Restore ${cut.reason} cut at ${formatTimecode(cut.start)}`}
                  style={{ left: pct(cut.start), width: `max(4px, ${((cut.end - cut.start) / clip.duration) * 100}%)` }}
                  className="absolute top-0 bottom-0 bg-[#93000a]/80 hover:bg-[#93000a]/50 z-10"
                />
              ))}

              {/* Split Points */}
              {clip.splitPoints.map((sp, idx) => (
                <div
                  key={idx}
                  style={{ left: pct(sp) }}
                  className="absolute top-0 bottom-0 w-0.5 bg-amber-300 z-20"
                  title={`Cut at ${formatTimecode(sp)}`}
                />
              ))}
            </div>
          </div>

          {/* TRACK 2: A1 Subtitles / Speech */}
          <div className="relative w-full h-9 bg-[#201f22] rounded-lg flex items-center overflow-hidden">
            <div className="w-[180px] shrink-0 h-full px-2.5 flex items-center gap-1.5 bg-[#0e0e10]/85 border-r border-[#353437]/60 font-mono text-[10px] text-[#ccc3d8] z-10">
              <MessageSquare className="w-3.5 h-3.5 text-[#4edea3] shrink-0" />
              <span className="truncate">A1 · Subtitles / Speech</span>
            </div>

            <div className="relative flex-1 h-full flex items-center">
              {clip.segments.map((seg) => {
                const text = seg.words.filter((w) => isWordKept(w, keeps)).map((w) => w.text).join(' ');
                if (!text) return null;
                return (
                  <button
                    key={seg.id}
                    type="button"
                    title={text}
                    onClick={() => onSeek(seg.start + 0.02)}
                    style={{ left: pct(seg.start), width: `${((seg.end - seg.start) / clip.duration) * 100}%` }}
                    className="absolute h-6 rounded px-1 font-mono text-[9px] text-left truncate transition-colors bg-[#2a2a2c] hover:bg-[#353437] text-[#e5e1e4] ring-1 ring-[#0e0e10]"
                  >
                    {text}
                  </button>
                );
              })}
            </div>
          </div>

          {/* TRACK 3: V2 Injected B-Roll */}
          <div className="relative w-full h-8 bg-[#201f22] rounded-lg flex items-center overflow-hidden">
            <div className="w-[180px] shrink-0 h-full px-2.5 flex items-center gap-1.5 bg-[#0e0e10]/85 border-r border-[#353437]/60 font-mono text-[10px] text-[#ccc3d8] z-10">
              <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">V2 · Injected B-Roll</span>
            </div>

            <div className="relative flex-1 h-full flex items-center">
              {clip.brollItems.map((b) => {
                const leftPct = (b.start / clip.duration) * 100;
                const widthPct = (b.duration / clip.duration) * 100;
                return (
                  <div
                    key={b.id}
                    style={{ left: `${leftPct}%`, width: `${Math.max(8, widthPct)}%` }}
                    className="absolute h-5 bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/35 rounded px-2 flex items-center justify-between font-mono text-[9px] group"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSeek(b.start + 0.1);
                      }}
                      className="truncate flex items-center gap-1 text-left"
                    >
                      <Layers className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">{b.label}</span>
                    </button>
                    <div className="flex items-center gap-1 ml-1 shrink-0">
                      <span className="tabular-nums">{b.duration.toFixed(1)}s</span>
                      <button
                        type="button"
                        aria-label={`Remove ${b.label}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveBroll(b.id);
                        }}
                        className="opacity-70 hover:opacity-100 hover:text-white"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* TRACK 4: A2 Sound FX & Hits */}
          <div className="relative w-full h-8 bg-[#201f22] rounded-lg flex items-center overflow-hidden">
            <div className="w-[180px] shrink-0 h-full px-2.5 flex items-center gap-1.5 bg-[#0e0e10]/85 border-r border-[#353437]/60 font-mono text-[10px] text-[#ccc3d8] z-10">
              <Volume2 className="w-3.5 h-3.5 text-[#bea8ff] shrink-0" />
              <span className="truncate">A2 · Sound FX &amp; Hits</span>
            </div>

            <div className="relative flex-1 h-full flex items-center">
              {/* SFX Markers */}
              {clip.sfxMarkers.map((sfx) => (
                <div
                  key={sfx.id}
                  style={{ left: pct(sfx.time) }}
                  className={`absolute px-1.5 py-0.5 rounded font-mono text-[8px] flex items-center gap-1 shadow-sm whitespace-nowrap ${
                    sfx.type === 'boom'
                      ? 'bg-[#7c3aed] text-[#ede0ff] font-bold shadow-[0_0_8px_rgba(124,58,237,0.4)]'
                      : 'bg-[#353437] text-[#d2bbff]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSeek(sfx.time);
                      playSfxPreview(sfx.type, volume);
                    }}
                    className="flex items-center gap-1"
                    title="Click to preview SFX"
                  >
                    {sfx.type === 'boom' ? (
                      <Zap className="w-2.5 h-2.5 text-[#4edea3]" />
                    ) : (
                      <Volume2 className="w-2.5 h-2.5" />
                    )}
                    <span>{sfx.label}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${sfx.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveSfx(sfx.id);
                    }}
                    className="opacity-70 hover:opacity-100"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
