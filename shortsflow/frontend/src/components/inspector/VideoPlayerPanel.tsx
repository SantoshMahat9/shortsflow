import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Crop,
  Heart,
  Maximize2,
  MessageCircle,
  Minimize2,
  Music2,
  Pause,
  Play,
  Repeat,
  Share2,
  SkipBack,
  SkipForward,
  UserCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  AspectRatioMode,
  BrandKitConfig,
  ClipData,
  HighlightColor,
  HudMode,
  TranscriptWord,
} from '../../types/studio';
import { formatTimecode } from '../../utils/audioSynth';

interface VideoPlayerPanelProps {
  clip: ClipData;
  playhead: number;
  isPlaying: boolean;
  isLooping: boolean;
  volume: number;
  playbackSpeed: number;
  brandKit: BrandKitConfig;
  onTogglePlay: () => void;
  onStepFrame: (deltaSeconds: number) => void;
  onToggleLoop: () => void;
  onChangeVolume: (vol: number) => void;
  onCycleSpeed: () => void;
  onChangeHudMode: (mode: HudMode) => void;
}

const CAPTION_HIGHLIGHT_TEXT: Record<HighlightColor, string> = {
  yellow: 'text-yellow-300 drop-shadow-[0_2px_12px_rgba(250,204,21,0.65)]',
  emerald: 'text-[#4edea3] drop-shadow-[0_2px_12px_rgba(78,222,163,0.65)]',
  violet: 'text-[#d2bbff] drop-shadow-[0_2px_12px_rgba(210,187,255,0.65)]',
  cyan: 'text-cyan-300 drop-shadow-[0_2px_12px_rgba(34,211,238,0.65)]',
  pink: 'text-pink-400 drop-shadow-[0_2px_12px_rgba(244,114,182,0.65)]',
};

const FONT_FAMILY_CLASS: Record<string, string> = {
  'Plus Jakarta Sans': 'font-[var(--font-display)] font-extrabold',
  'Montserrat Black': 'font-[var(--font-display)] font-black tracking-tighter',
  'Beast Bold': 'font-[var(--font-display)] font-black tracking-wide',
  'Futura Heavy': 'font-[var(--font-sans)] font-extrabold tracking-tight',
};

export const VideoPlayerPanel: React.FC<VideoPlayerPanelProps> = ({
  clip,
  playhead,
  isPlaying,
  isLooping,
  volume,
  playbackSpeed,
  brandKit,
  onTogglePlay,
  onStepFrame,
  onToggleLoop,
  onChangeVolume,
  onCycleSpeed,
  onChangeHudMode,
}) => {
  const [isFullscreenModal, setIsFullscreenModal] = useState(false);
  const [manualCropPos, setManualCropPos] = useState({ x: 24, y: 18 });
  const frameRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const draggingCrop = useRef(false);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (isPlaying) {
      if (v.paused) v.play().catch(() => {});
    } else {
      if (!v.paused) v.pause();
    }
  }, [isPlaying]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = volume;
    v.playbackRate = playbackSpeed;
    v.loop = isLooping;
  }, [volume, playbackSpeed, isLooping]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (Math.abs(v.currentTime - playhead) > 0.35) {
      v.currentTime = playhead;
    }
  }, [playhead]);

  const allWords = useMemo(
    () => clip.segments.flatMap((s) => s.words),
    [clip.segments]
  );

  // Determine the 3-word caption window around current playhead
  const captionPhrase = useMemo(() => {
    if (allWords.length === 0) return { words: [] as TranscriptWord[], activeId: '' };
    let activeIdx = allWords.findIndex((w) => playhead >= w.start && playhead <= w.end);
    if (activeIdx === -1) {
      activeIdx = allWords.findIndex((w) => w.start > playhead);
      if (activeIdx === -1) activeIdx = allWords.length - 1;
      else if (activeIdx > 0) activeIdx -= 1;
    }
    const windowStart = Math.max(0, Math.floor(activeIdx / 3) * 3);
    const windowWords = allWords.slice(windowStart, windowStart + 3);
    return {
      words: windowWords,
      activeId: allWords[activeIdx]?.id ?? '',
    };
  }, [allWords, playhead]);

  const activeBroll = useMemo(
    () =>
      clip.brollItems.find(
        (b) => playhead >= b.start && playhead <= b.start + b.duration
      ) || null,
    [clip.brollItems, playhead]
  );

  const activeEmoji = useMemo(() => {
    if (!clip.autoInsertEmojis) return null;
    const withEmoji = captionPhrase.words.find((w) => w.emoji);
    return withEmoji?.emoji ?? null;
  }, [clip.autoInsertEmojis, captionPhrase]);

  // Subtle dynamic speaker coordinates during playback
  const speakerCoords = useMemo(() => {
    if (clip.reframeMode === 'manual') {
      return {
        x: Math.round(manualCropPos.x * 17.5),
        y: Math.round(manualCropPos.y * 12),
      };
    }
    const offset = isPlaying ? Math.round(Math.sin(playhead * 2.5) * 6) : 0;
    return { x: 420 + offset, y: 218 + Math.round(offset * 0.5) };
  }, [clip.reframeMode, manualCropPos, isPlaying, playhead]);

  const handleCropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingCrop.current || !frameRef.current || clip.reframeMode !== 'manual') return;
    const rect = frameRef.current.getBoundingClientRect();
    const xPct = Math.min(46, Math.max(2, ((e.clientX - rect.left) / rect.width) * 100 - 26));
    const yPct = Math.min(62, Math.max(4, ((e.clientY - rect.top) / rect.height) * 100 - 13));
    setManualCropPos({ x: xPct, y: yPct });
  };

  const aspectFrameClass: Record<AspectRatioMode, string> = {
    '9:16': 'w-[300px] sm:w-[310px] h-[540px] sm:h-[550px] rounded-[2.5rem]',
    '1:1': 'w-[340px] sm:w-[390px] h-[340px] sm:h-[390px] rounded-2xl',
    '16:9': 'w-full max-w-[480px] aspect-video rounded-2xl',
  };

  const renderViewport = (expanded = false) => (
    <div
      className={`relative bg-black p-2.5 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.9),0_0_24px_rgba(124,58,237,0.16)] flex flex-col justify-between overflow-hidden transition-all duration-200 ${
        expanded ? 'w-[360px] h-[640px] rounded-[2.5rem]' : aspectFrameClass[clip.aspectRatio]
      }`}
    >
      <div
        ref={frameRef}
        onPointerMove={handleCropPointerMove}
        onPointerUp={() => {
          draggingCrop.current = false;
        }}
        onPointerLeave={() => {
          draggingCrop.current = false;
        }}
        className={`relative w-full h-full overflow-hidden bg-[#0e0e10] flex items-center justify-center ${
          clip.aspectRatio === '9:16' || expanded ? 'rounded-[2rem]' : 'rounded-xl'
        }`}
      >
        {/* Video Frame Layer */}
        {activeBroll ? (
          <div className="relative w-full h-full">
            <img
              src={activeBroll.imageUrl}
              alt={activeBroll.label}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover scale-105 transition-transform duration-700"
            />
            <div className="absolute top-3 left-3 px-2 py-1 rounded bg-[#0e0e10]/85 backdrop-blur text-[10px] font-mono text-amber-300">
              B-ROLL · {activeBroll.label}
            </div>
          </div>
        ) : clip.videoUrl ? (
          <video
            ref={videoRef}
            src={clip.videoUrl}
            poster={clip.thumbnailUrl || clip.speakerImage}
            playsInline
            preload="auto"
            muted={volume === 0}
            className="w-full h-full object-cover"
          />
        ) : clip.reframeMode === 'split' ? (
          <div className="w-full h-full grid grid-rows-2 gap-0.5 bg-black">
            <img
              src={clip.speakerImage}
              alt="Primary podcast host"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-top"
            />
            <img
              src={clip.secondarySpeakerImage}
              alt="Podcast co-host"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-top"
            />
          </div>
        ) : (
          <img
            src={clip.speakerImage}
            alt="Speaker preview"
            referrerPolicy="no-referrer"
            className={`w-full h-full object-cover transition-transform duration-300 ${
              isPlaying ? 'scale-[1.03]' : 'scale-100'
            }`}
          />
        )}

        {/* Watermark if enabled in Brand Kit */}
        {brandKit.watermarkEnabled && clip.hudMode !== 'clean' && (
          <div className="absolute top-3 right-3 px-2 py-0.5 rounded bg-black/55 backdrop-blur-sm text-[10px] font-mono text-[#e5e1e4]/85 pointer-events-none">
            {brandKit.watermarkText}
          </div>
        )}

        {/* AI Auto-Reframing Facial Tracking Bounding Box */}
        {!activeBroll && clip.hudMode !== 'clean' && clip.reframeMode !== 'split' && (
          <div
            onPointerDown={() => {
              if (clip.reframeMode === 'manual') draggingCrop.current = true;
            }}
            style={
              clip.reframeMode === 'manual'
                ? { top: `${manualCropPos.y}%`, left: `${manualCropPos.x}%` }
                : { top: '18%', left: '24%' }
            }
            className={`absolute w-[52%] h-[27%] rounded-lg flex flex-col justify-between p-1.5 bg-[#d2bbff]/10 ring-1 ring-[#d2bbff]/50 shadow-[0_0_12px_rgba(124,58,237,0.3)] transition-all ${
              clip.reframeMode === 'manual' ? 'cursor-grab active:cursor-grabbing' : 'pointer-events-none'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="px-1.5 py-0.5 rounded bg-[#0e0e10]/90 backdrop-blur-md text-[#d2bbff] font-mono text-[8px] flex items-center gap-1 whitespace-nowrap">
                <UserCheck className="w-2.5 h-2.5 text-[#4edea3]" />
                <span>
                  {clip.reframeMode === 'manual' ? 'Manual Crop' : 'Active Speaker · 99.4%'}
                </span>
              </span>
              <span className="w-1.5 h-1.5 rounded-full bg-[#4edea3] shrink-0" />
            </div>
            <div className="flex justify-between items-end">
              <span className="text-[#d2bbff] font-mono text-[7px] bg-[#0e0e10]/75 px-1 rounded tabular-nums">
                X: {speakerCoords.x} | Y: {speakerCoords.y}
              </span>
              <span className="text-[#d2bbff] font-mono text-[7px] bg-[#0e0e10]/75 px-1 rounded">
                {clip.reframeMode === 'manual' ? 'Drag' : 'Lock: Center'}
              </span>
            </div>
          </div>
        )}

        {/* Dynamic On-Screen Animated Captions - only render as overlay preview if video is NOT yet rendered */}
        {!clip.videoUrl && captionPhrase.words.length > 0 && (
          <div
            className={`absolute inset-x-3 flex flex-col items-center text-center pointer-events-none ${
              clip.aspectRatio === '16:9' ? 'bottom-6' : 'bottom-[24%]'
            }`}
          >
            <div className="bg-[#0e0e10]/85 backdrop-blur-md px-3 py-1.5 rounded-xl flex flex-wrap items-center justify-center gap-1.5 shadow-2xl">
              {captionPhrase.words.map((w) => {
                const isWordActive = w.id === captionPhrase.activeId;
                const effectiveHighlight = w.highlight || (isWordActive ? clip.keywordHighlight : null);
                const formattedText =
                  clip.textCase === 'uppercase' ? w.text.toUpperCase() : w.text;

                return (
                  <span
                    key={w.id}
                    className={`${
                      FONT_FAMILY_CLASS[clip.typeface] || FONT_FAMILY_CLASS['Plus Jakarta Sans']
                    } ${
                      isWordActive ? 'text-[21px] scale-105' : 'text-[18px]'
                    } leading-tight transition-transform ${
                      effectiveHighlight && isWordActive
                        ? CAPTION_HIGHLIGHT_TEXT[effectiveHighlight]
                        : effectiveHighlight
                        ? CAPTION_HIGHLIGHT_TEXT[effectiveHighlight]
                        : 'text-[#e5e1e4] drop-shadow-md'
                    }`}
                  >
                    {formattedText}
                  </span>
                );
              })}
            </div>

            {activeEmoji && (
              <div className="text-[24px] mt-1 drop-shadow-lg" aria-hidden="true">
                {activeEmoji}
              </div>
            )}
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
                <span className="font-mono text-[9px] text-[#e5e1e4] font-bold tabular-nums">
                  142K
                </span>
              </div>
              <div className="flex flex-col items-center gap-0.5">
                <div className="w-8 h-8 rounded-full bg-[#353437]/85 flex items-center justify-center text-[#e5e1e4]">
                  <MessageCircle className="w-4 h-4" />
                </div>
                <span className="font-mono text-[9px] text-[#e5e1e4] font-bold tabular-nums">
                  3.8K
                </span>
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
                  {clip.title} #aihardware #compute
                </div>
                <div className="flex items-center gap-1 text-[9px] text-white/75 mt-1">
                  <Music2 className="w-2.5 h-2.5" />
                  <span>Original Audio · Future Built</span>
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
      className="col-span-12 xl:col-span-5 flex flex-col items-center justify-between bg-[#1c1b1d] rounded-xl p-4 min-h-[640px] ring-1 ring-[#4a4455]/20"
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
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-[#201f22] text-[#4edea3] font-mono text-[11px] tabular-nums">
            <span>60 FPS</span>
          </div>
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
        {renderViewport(false)}
      </div>

      {/* Playback Controller Dock */}
      <div className="w-full bg-[#0e0e10] rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 mt-2 ring-1 ring-[#4a4455]/25">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onStepFrame(-0.5)}
            title="Step Back 0.5s"
            aria-label="Step back"
            className="p-1.5 rounded text-[#958da1] hover:text-[#e5e1e4] transition-colors"
          >
            <SkipBack className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
            className="w-9 h-9 rounded-lg bg-[#d2bbff] text-[#3f008e] flex items-center justify-center hover:scale-105 active:scale-95 transition-all shadow-[0_0_12px_rgba(210,187,255,0.4)]"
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
            title="Step Forward 0.5s"
            aria-label="Step forward"
            className="p-1.5 rounded text-[#958da1] hover:text-[#e5e1e4] transition-colors"
          >
            <SkipForward className="w-4 h-4" />
          </button>
        </div>

        {/* Timecode Counter */}
        <div className="flex items-center gap-1.5 font-mono text-[13px] tabular-nums">
          <span className="text-[#d2bbff] font-bold">{formatTimecode(playhead)}</span>
          <span className="text-[#958da1]">/</span>
          <span className="text-[#ccc3d8]">{formatTimecode(clip.duration)}</span>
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
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onTogglePlay}
              className="px-4 py-2 rounded-lg bg-[#d2bbff] text-[#3f008e] text-[13px] font-semibold flex items-center gap-1.5"
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <span className="font-mono text-[13px] text-[#ccc3d8] tabular-nums">
              {formatTimecode(playhead)} / {formatTimecode(clip.duration)}
            </span>
          </div>
        </div>
      )}
    </section>
  );
};
