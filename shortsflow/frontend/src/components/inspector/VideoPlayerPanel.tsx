import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Crop,
  Heart,
  Layers,
  Loader2,
  Maximize2,
  MessageCircle,
  Minimize2,
  Pause,
  Play,
  Repeat,
  Share2,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AspectRatioMode, BrandKitConfig, ClipData, HighlightColor, HudMode } from '../../types/studio';
import { API_BASE } from '../../api';
import { TEMPLATE_LOOK } from '../../data/captionPresets';
import { formatTimecode } from '../../utils/audioSynth';
import { captionGroups, editedDuration, isKept, KeepRange, mapTime } from '../../utils/timeline';

export type PreviewState =
  | { status: 'loading' }
  | { status: 'ready'; url: string; note: string | null }
  | { status: 'error'; message: string };

interface VideoPlayerPanelProps {
  clip: ClipData;
  keeps: KeepRange[];
  preview: PreviewState;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  playhead: number;
  isPlaying: boolean;
  isLooping: boolean;
  volume: number;
  playbackSpeed: number;
  brandKit: BrandKitConfig;
  onTogglePlay: () => void;
  onStepFrame: (deltaSeconds: number) => void;
  onSeek: (timeSeconds: number) => void;
  onToggleLoop: () => void;
  onChangeVolume: (vol: number) => void;
  onCycleSpeed: () => void;
  onChangeHudMode: (mode: HudMode) => void;
}

/** Same colours as BRAND_ACCENT_ASS in the backend. */
const HIGHLIGHT_HEX: Record<HighlightColor, string> = {
  yellow: '#FACC15',
  emerald: '#4EDEA3',
  violet: '#D2BBFF',
  cyan: '#22D3EE',
  pink: '#EC4899',
};

export const VideoPlayerPanel: React.FC<VideoPlayerPanelProps> = ({
  clip,
  keeps,
  preview,
  videoRef,
  playhead,
  isPlaying,
  isLooping,
  volume,
  playbackSpeed,
  brandKit,
  onTogglePlay,
  onStepFrame,
  onSeek,
  onToggleLoop,
  onChangeVolume,
  onCycleSpeed,
  onChangeHudMode,
}) => {
  const [isFullscreenModal, setIsFullscreenModal] = useState(false);
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volume;
    v.playbackRate = playbackSpeed;
  }, [volume, playbackSpeed, preview, isFullscreenModal, videoRef]);

  // Draw the captions exactly as the export will: same grouping, case, font and colours.
  const groups = useMemo(() => captionGroups(clip, keeps), [clip, keeps]);
  const outTime = mapTime(playhead, keeps);
  const inCut = !isKept(playhead, keeps);
  const group = inCut || clip.subtitleMode === 'original'
    ? undefined
    : groups.find((g) => outTime >= g[0].start && outTime <= g[g.length - 1].end);
  const activeIdx = group ? group.reduce((idx, w, i) => (outTime >= w.start ? i : idx), 0) : -1;
  const look = TEMPLATE_LOOK[clip.template];
  const upper = clip.textCase ? clip.textCase === 'uppercase' : look.uppercase;
  const accent = clip.keywordHighlight ? HIGHLIGHT_HEX[clip.keywordHighlight] : look.color;

  const activeBroll =
    clip.brollItems.find((b) => playhead >= b.start && playhead < b.start + b.duration) || null;
  const brollUrl = activeBroll
    ? activeBroll.imageUrl.startsWith('/') ? `${API_BASE}${activeBroll.imageUrl}` : activeBroll.imageUrl
    : '';

  const aspectFrameClass: Record<AspectRatioMode, string> = {
    '9:16': 'w-[270px] sm:w-[310px] h-[480px] sm:h-[550px] rounded-[2.5rem]',
    '1:1': 'w-full max-w-[390px] aspect-square rounded-2xl',
    '16:9': 'w-full max-w-[480px] aspect-video rounded-2xl',
  };

  const renderViewport = (expanded = false) => (
    <div
      className={`relative bg-black p-2.5 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.9),0_0_24px_rgba(124,58,237,0.16)] flex flex-col justify-between overflow-hidden transition-all duration-200 ${
        expanded && clip.aspectRatio === '9:16' ? 'h-[min(640px,75vh)] aspect-[9/16] rounded-[2.5rem]' : aspectFrameClass[clip.aspectRatio]
      }`}
    >
      <div
        className={`relative w-full h-full overflow-hidden bg-[#0e0e10] flex items-center justify-center ${
          clip.aspectRatio === '9:16' ? 'rounded-[2rem]' : 'rounded-xl'
        }`}
      >
        {/* The video stays mounted under B-roll so its sound keeps playing. */}
        {preview.status === 'ready' ? (
          <video
            ref={videoRef}
            src={preview.url}
            poster={clip.thumbnailUrl || undefined}
            playsInline
            preload="auto"
            muted={volume === 0}
            onLoadedMetadata={(e) => {
              // Also runs when the player moves in or out of the large preview.
              e.currentTarget.currentTime = playhead;
              e.currentTarget.volume = volume;
              e.currentTarget.playbackRate = playbackSpeed;
              if (isPlaying) e.currentTarget.play().catch(() => {});
            }}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center gap-2 p-4 text-center text-[12px] text-[#ccc3d8]">
            {preview.status === 'loading' ? (
              <>
                <Loader2 className="w-6 h-6 animate-spin text-[#d2bbff]" />
                Preparing the preview. A new layout takes a little while the first time.
              </>
            ) : (
              <span className="text-[#ffb4ab]">Preview failed: {preview.message}</span>
            )}
          </div>
        )}

        {activeBroll &&
          (/\.(mp4|mov|webm)$/i.test(brollUrl) ? (
            <video key={activeBroll.id} src={brollUrl} autoPlay muted playsInline className="absolute inset-0 w-full h-full object-cover" />
          ) : (
            <img src={brollUrl} alt={activeBroll.label} className="absolute inset-0 w-full h-full object-cover" />
          ))}

        {activeBroll && (
          <div className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-amber-500/85 px-2 py-0.5 text-[10px] font-mono font-bold text-black shadow pointer-events-none">
            <Layers className="w-3 h-3" />
            <span className="truncate max-w-[140px]">B-ROLL · {activeBroll.label}</span>
          </div>
        )}

        {/* Watermark if enabled in Brand Kit */}
        {brandKit.watermarkEnabled && brandKit.watermarkText && (
          <div className="absolute top-3 right-3 px-2 py-0.5 rounded bg-black/55 backdrop-blur-sm text-[10px] font-mono text-[#e5e1e4]/85 pointer-events-none">
            {brandKit.watermarkText}
          </div>
        )}

        {group && (
          <div
            className={`absolute inset-x-3 text-center pointer-events-none ${
              clip.aspectRatio === '9:16' ? 'bottom-[19%]' : 'bottom-6'
            }`}
          >
            <span
              className="inline-block px-2 py-0.5 text-[19px] leading-tight font-black"
              style={{
                fontFamily: `"${clip.typeface || 'DejaVu Sans'}", Arial, sans-serif`,
                backgroundColor: look.box ? '#7C3AED' : undefined,
                textShadow: look.box ? undefined : '0 0 3px #000, 0 0 3px #000, 0 2px 4px #000',
              }}
            >
              {group.map((w, i) => (
                <React.Fragment key={w.id}>
                  {i > 0 && ' '}
                  <span
                    style={{
                      color: w.highlight ? HIGHLIGHT_HEX[w.highlight] : i === activeIdx ? accent : '#fff',
                      fontSize: i === activeIdx ? '1.1em' : undefined,
                    }}
                  >
                    {upper ? w.text.toUpperCase() : w.text}
                  </span>
                </React.Fragment>
              ))}
            </span>
          </div>
        )}
        {inCut && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-[12px] text-[#ffb4ab] pointer-events-none">
            This part is cut
          </div>
        )}

        {/* Simulated TikTok / Reels / Feed Overlay Elements */}
        {clip.hudMode !== 'clean' && clip.aspectRatio === '9:16' && (
          <>
            <div className="absolute right-2.5 bottom-16 flex flex-col gap-2.5 items-center opacity-85 pointer-events-none">
              <div className="flex flex-col items-center gap-0.5">
                <div className="w-8 h-8 rounded-full bg-[#353437]/85 flex items-center justify-center text-[#e5e1e4]">
                  <Heart className="w-4 h-4" />
                </div>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <div className="w-8 h-8 rounded-full bg-[#353437]/85 flex items-center justify-center text-[#e5e1e4]">
                  <MessageCircle className="w-4 h-4" />
                </div>
              </div>
              {clip.hudMode === 'tiktok' && (
                <div className="w-8 h-8 rounded-full bg-[#353437]/85 flex items-center justify-center text-[#e5e1e4]">
                  <Bookmark className="w-4 h-4" />
                </div>
              )}
              <div className="w-8 h-8 rounded-full bg-[#353437]/85 flex items-center justify-center text-[#e5e1e4]">
                <Share2 className="w-4 h-4" />
              </div>
            </div>

            {clip.hudMode === 'tiktok' || clip.hudMode === 'reels' ? (
              <div className="absolute left-3 right-14 bottom-4 text-left pointer-events-none">
                <div className="text-[11px] font-semibold text-white">
                  {brandKit.watermarkText}
                </div>
                <div className="text-[10px] text-white/80 line-clamp-1 mt-0.5">
                  {clip.title}
                </div>
              </div>
            ) : (
              <div className="absolute bottom-0 inset-x-0 h-16 pointer-events-none flex items-center justify-center bg-gradient-to-t from-[#7c3aed]/20 to-transparent">
                <span className="font-mono text-[8px] text-[#bea8ff] tracking-wider uppercase">
                  Safe Action &amp; Title Boundary ({brandKit.safeZoneMarginPx}px)
                </span>
              </div>
            )}
          </>
        )}

        {/* Tap Play Overlay when paused */}
        {!isPlaying && (
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label="Play clip preview"
            className="absolute inset-0 flex items-center justify-center bg-black/15 opacity-0 hover:opacity-100 transition-opacity"
          >
            <div className="w-12 h-12 rounded-full bg-[#0e0e10]/80 text-[#d2bbff] flex items-center justify-center ring-1 ring-[#d2bbff]/50">
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </div>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <section
      aria-label="Vertical video studio player"
      className="order-first xl:order-none col-span-12 xl:col-span-5 flex flex-col items-center justify-between bg-[#1c1b1d] rounded-xl p-4 min-h-[640px] ring-1 ring-[#4a4455]/20"
    >
      {/* Top Canvas Overlay HUD Controls */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-1 bg-[#0e0e10] p-1 rounded-lg">
          {(
            [
              { id: 'feed', label: '9:16 Feed', icon: Crop },
              { id: 'tiktok', label: 'TikTok UI', icon: null },
              { id: 'reels', label: 'Reels UI', icon: null },
              { id: 'clean', label: 'Clean', icon: null },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = clip.hudMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeHudMode(tab.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-[#7c3aed] text-[#ede0ff]'
                    : 'text-[#958da1] hover:text-[#e5e1e4]'
                }`}
              >
                {Icon && <Icon className="w-3 h-3" />}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsFullscreenModal(true)}
            aria-label="Expand player preview"
            className="p-1.5 rounded text-[#958da1] hover:text-[#e5e1e4] hover:bg-[#201f22] transition-colors"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Preview Frame */}
      <div className="my-auto flex items-center justify-center w-full py-2">
        {!isFullscreenModal && renderViewport(false)}
      </div>
      {preview.status === 'ready' && preview.note && (
        <p className="text-[11px] text-[#ccc3d8]">{preview.note}</p>
      )}

      {/* Playback Controller Dock */}
      <div className="w-full bg-[#0e0e10] rounded-xl px-4 py-2.5 flex flex-col gap-2 mt-2 ring-1 ring-[#4a4455]/25">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-[#958da1] tabular-nums w-10">
            {formatTimecode(playhead)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0.1, clip.duration)}
            step={0.05}
            value={Math.min(playhead, clip.duration)}
            onChange={(e) => onSeek(parseFloat(e.target.value))}
            aria-label="Scrub clip playback"
            className="flex-1 h-1.5 accent-[#d2bbff] cursor-pointer"
          />
          <span className="font-mono text-[10px] text-[#958da1] tabular-nums w-10 text-right">
            {formatTimecode(clip.duration)}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onStepFrame(-0.5)}
              title="Step Back 0.5s (Left Arrow)"
              aria-label="Step back"
              className="p-1.5 rounded text-[#958da1] hover:text-[#e5e1e4] transition-colors"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              disabled={preview.status !== 'ready'}
              aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
              className="disabled:opacity-40 w-9 h-9 rounded-lg bg-[#d2bbff] text-[#3f008e] flex items-center justify-center hover:scale-105 active:scale-95 transition-all shadow-[0_0_12px_rgba(210,187,255,0.4)]"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onStepFrame(0.5)}
              title="Step Forward 0.5s (Right Arrow)"
              aria-label="Step forward"
              className="p-1.5 rounded text-[#958da1] hover:text-[#e5e1e4] transition-colors"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          {/* Timecode Counter */}
          <div className="flex items-center gap-1.5 font-mono text-[13px] tabular-nums">
            <span className="text-[#d2bbff] font-bold">{formatTimecode(outTime)}</span>
            <span className="text-[#958da1]">/</span>
            <span className="text-[#ccc3d8]">{formatTimecode(editedDuration(keeps))}</span>
          </div>

          {/* Utilities */}
          <div className="flex items-center gap-2 text-[#958da1]">
            <button
              type="button"
              onClick={onToggleLoop}
              title="Toggle Loop Playback"
              aria-pressed={isLooping}
              className={`p-1 rounded transition-colors ${
                isLooping ? 'text-[#d2bbff]' : 'text-[#958da1] hover:text-[#e5e1e4]'
              }`}
            >
              <Repeat className="w-4 h-4" />
            </button>

            <div className="hidden sm:flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onChangeVolume(volume > 0 ? 0 : 0.8)}
                aria-label={volume > 0 ? 'Mute audio' : 'Unmute audio'}
                className="hover:text-[#e5e1e4]"
              >
                {volume > 0 ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4 text-[#ffb4ab]" />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => onChangeVolume(parseFloat(e.target.value))}
                aria-label="Preview volume"
                className="w-14 accent-[#d2bbff] cursor-pointer h-1"
              />
            </div>

            <button
              type="button"
              onClick={onCycleSpeed}
              className="px-2 py-0.5 rounded bg-[#201f22] text-[#ccc3d8] hover:text-[#e5e1e4] font-mono text-[11px] tabular-nums whitespace-nowrap"
            >
              {playbackSpeed.toFixed(playbackSpeed % 1 === 0 ? 1 : 2)}x
            </button>
          </div>
        </div>
      </div>

      {/* Expanded Fullscreen Preview Overlay */}
      {isFullscreenModal && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex flex-col items-center justify-center gap-4 p-4">
          <div className="flex items-center gap-4">
            <span className="font-[var(--font-display)] text-[16px] font-semibold text-[#e5e1e4]">
              Clip {clip.number} · {clip.title}
            </span>
            <button
              type="button"
              onClick={() => setIsFullscreenModal(false)}
              className="px-3 py-1.5 rounded-lg bg-[#2a2a2c] text-[#e5e1e4] text-[12px] flex items-center gap-1.5 hover:bg-[#39393b]"
            >
              <Minimize2 className="w-4 h-4" />
              Exit Preview
            </button>
          </div>
          {renderViewport(true)}
          <div className="w-full max-w-md flex flex-col gap-2">
            <input
              type="range"
              min={0}
              max={Math.max(0.1, clip.duration)}
              step={0.05}
              value={Math.min(playhead, clip.duration)}
              onChange={(e) => onSeek(parseFloat(e.target.value))}
              aria-label="Scrub fullscreen playback"
              className="w-full h-1.5 accent-[#d2bbff] cursor-pointer"
            />
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={onTogglePlay}
                className="px-4 py-2 rounded-lg bg-[#d2bbff] text-[#3f008e] text-[13px] font-semibold flex items-center gap-1.5"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {isPlaying ? 'Pause' : 'Play'}
              </button>
              <span className="font-mono text-[13px] text-[#ccc3d8] tabular-nums">
                {formatTimecode(outTime)} / {formatTimecode(editedDuration(keeps))}
              </span>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
