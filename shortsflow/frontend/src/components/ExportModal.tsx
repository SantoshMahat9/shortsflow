import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  Film,
  Sparkles,
  X,
  RefreshCw,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import { ClipData } from '../types/studio';
import { API_BASE, exportStudioClip, StudioExportResult } from '../api';
import type { CaptionTemplateId } from '../types';

interface ExportModalProps {
  isOpen: boolean;
  clip: ClipData;
  onCompleteRender: (minutesUsed: number) => void;
  onClose: () => void;
}

/** Studio preset names ("Hormozi Bold", "Clean Studio") -> backend caption template id. */
function captionTemplateFor(presetName: string): CaptionTemplateId {
  const name = (presetName || '').toLowerCase();
  const ids: CaptionTemplateId[] = ['hormozi', 'karaoke', 'beast', 'box', 'clean'];
  return ids.find((id) => name.includes(id)) ?? 'hormozi';
}

function toSrtTime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec - Math.floor(sec)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(
    2,
    '0'
  )},${String(ms).padStart(3, '0')}`;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  clip,
  onCompleteRender,
  onClose,
}) => {
  const [resolution, setResolution] = useState<'4K' | '1080p'>('1080p');
  const [fps, setFps] = useState<'60' | '30'>('60');
  const [burnCaptions, setBurnCaptions] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState(false);
  const [exportResult, setExportResult] = useState<StudioExportResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const STAGES = [
    'Preparing source video stream & trim markers...',
    `Applying ${clip.aspectRatio} smart reframing & auto-tracking...`,
    `Compositing ${clip.brollItems.length} B-Roll overlays & ${clip.sfxMarkers.length} SFX audio tracks...`,
    `Burning ${clip.presetName} animated captions & encoding ${resolution} @ ${fps}fps...`,
    'Master render complete!',
  ];

  useEffect(() => {
    if (!isOpen) {
      setRendering(false);
      setProgress(0);
      setDone(false);
      setExportResult(null);
      setErrorMessage(null);
      setStageIndex(0);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleStartRender = async () => {
    setRendering(true);
    setErrorMessage(null);
    setProgress(15);
    setStageIndex(0);

    const stageTimer = setInterval(() => {
      setProgress((prev) => {
        const next = Math.min(88, prev + 12);
        if (next > 70) setStageIndex(3);
        else if (next > 45) setStageIndex(2);
        else if (next > 20) setStageIndex(1);
        return next;
      });
    }, 600);

    try {
      const realClipId = clip.id.startsWith('studio-') ? clip.id.replace('studio-', '') : clip.id;
      const res = await exportStudioClip(realClipId, {
        aspect_ratio: clip.aspectRatio,
        resolution,
        fps: Number(fps),
        burn_captions: burnCaptions,
        trim_start: clip.trimStart,
        trim_end: clip.trimEnd,
        reframe_mode: clip.reframeMode,
        caption_preset: captionTemplateFor(clip.presetName),
        // Edited transcript (spelling fixes, removed fillers) so the export matches the editor.
        words: clip.segments.flatMap((seg) =>
          seg.words.map((w) => ({ word: w.text, start: w.start, end: w.end }))
        ),
        words_relative: true,
        sfx_markers: clip.sfxMarkers.map((s) => ({ type: s.type, time: s.time })),
        broll_items: clip.brollItems.map((b) => ({
          label: b.label,
          start: b.start,
          duration: b.duration,
          imageUrl: b.imageUrl,
        })),
      });

      clearInterval(stageTimer);
      setProgress(100);
      setStageIndex(4);
      setExportResult(res);
      setDone(true);
      setRendering(false);
      onCompleteRender(Math.max(1, Math.round((clip.trimEnd - clip.trimStart) / 60)));
    } catch (err: any) {
      clearInterval(stageTimer);
      setRendering(false);
      setErrorMessage(err.message || 'Render failed. Please try again.');
    }
  };

  const handleDownloadSrt = () => {
    const lines: string[] = [];
    let idx = 1;
    clip.segments.forEach((seg) => {
      const text = seg.words.map((w) => w.text).join(' ');
      if (!text.trim()) return;
      lines.push(`${idx}`);
      lines.push(`${toSrtTime(seg.start)} --> ${toSrtTime(seg.end)}`);
      lines.push(clip.textCase === 'uppercase' ? text.toUpperCase() : text);
      lines.push('');
      idx += 1;
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shortsflow-clip-${clip.number}.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadManifest = () => {
    const manifest = {
      clipNumber: clip.number,
      title: clip.title,
      aspectRatio: clip.aspectRatio,
      resolution,
      fps: Number(fps),
      burnCaptions,
      preset: clip.presetName,
      trimRange: [clip.trimStart, clip.trimEnd],
      brollItems: clip.brollItems.map((b) => ({ label: b.label, start: b.start, duration: b.duration })),
      sfxMarkers: clip.sfxMarkers,
    };
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shortsflow-clip-${clip.number}-spec.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-lg rounded-2xl bg-[#1c1b1d] ring-1 ring-[#4a4455]/60 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#4a4455]/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#d2bbff]" />
            <h2 className="font-[var(--font-display)] text-[17px] font-semibold text-[#e5e1e4]">
              Export Clip #{clip.number} ({clip.aspectRatio})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="p-1.5 rounded-lg text-[#958da1] hover:text-[#e5e1e4] hover:bg-[#2a2a2c]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 flex flex-col gap-5">
          {/* Clip Summary Banner */}
          <div className="p-3.5 rounded-xl bg-[#201f22] flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Film className="w-5 h-5 text-[#4edea3]" />
              <div>
                <div className="text-[13px] font-semibold text-[#e5e1e4]">{clip.title}</div>
                <div className="font-mono text-[11px] text-[#958da1] tabular-nums">
                  Trim: {clip.trimStart.toFixed(1)}s – {clip.trimEnd.toFixed(1)}s (
                  {(clip.trimEnd - clip.trimStart).toFixed(1)}s) · {clip.presetName}
                </div>
              </div>
            </div>
            <span className="font-mono text-[12px] font-semibold text-[#4edea3] tabular-nums">
              {clip.viralityScore.toFixed(1)} Virality
            </span>
          </div>

          {errorMessage && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center gap-2 text-rose-300 text-[12px]">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Config Grid (Visible when not rendering and not done) */}
          {!rendering && !done && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] text-[#958da1]">Output Resolution</label>
                  <div className="flex gap-1.5">
                    {(['1080p', '4K'] as const).map((res) => (
                      <button
                        key={res}
                        type="button"
                        onClick={() => setResolution(res)}
                        className={`flex-1 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                          resolution === res
                            ? 'bg-[#7c3aed] text-[#ede0ff]'
                            : 'bg-[#201f22] text-[#ccc3d8] hover:bg-[#2a2a2c]'
                        }`}
                      >
                        {res}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[11px] text-[#958da1]">Frame Rate</label>
                  <div className="flex gap-1.5">
                    {(['60', '30'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setFps(f)}
                        className={`flex-1 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                          fps === f
                            ? 'bg-[#7c3aed] text-[#ede0ff]'
                            : 'bg-[#201f22] text-[#ccc3d8] hover:bg-[#2a2a2c]'
                        }`}
                      >
                        {f} FPS
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Subtitle toggle */}
              <div className="flex items-center justify-between p-3 rounded-xl bg-[#201f22]">
                <div className="flex flex-col">
                  <span className="text-[12px] text-[#e5e1e4] font-medium">Burn Subtitles into Video</span>
                  <span className="text-[10px] text-[#958da1]">
                    Renders hardcoded styled captions with keyword highlights
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setBurnCaptions(!burnCaptions)}
                  className={`w-10 h-5 rounded-full flex items-center p-0.5 transition-colors ${
                    burnCaptions ? 'bg-[#4edea3] justify-end' : 'bg-[#353437] justify-start'
                  }`}
                >
                  <span className="w-4 h-4 rounded-full bg-[#003824]" />
                </button>
              </div>
            </>
          )}

          {/* Rendering Progress View */}
          {rendering && (
            <div className="py-6 flex flex-col gap-4">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[#e5e1e4] font-medium flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 text-[#4edea3] animate-spin" />
                  <span>{STAGES[stageIndex]}</span>
                </span>
                <span className="font-mono text-[#4edea3] font-bold">{progress}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#201f22] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#7c3aed] to-[#4edea3] transition-all duration-300 rounded-full"
                  style={{ width: `${progress}%` }}
                />
              </div>
              <span className="text-[11px] text-[#958da1] text-center">
                FFmpeg encoding hardware acceleration active...
              </span>
            </div>
          )}

          {/* Render Completed View */}
          {done && (
            <div className="py-4 flex flex-col gap-4 animate-fade-in">
              <div className="p-4 rounded-xl bg-[#007650]/20 border border-[#4edea3]/30 flex items-center gap-3">
                <CheckCircle2 className="w-6 h-6 text-[#4edea3] shrink-0" />
                <div>
                  <div className="text-[13px] font-semibold text-[#e5e1e4]">Master Render Ready!</div>
                  <div className="text-[11px] text-[#ccc3d8]">
                    {resolution} @ {fps}fps · {clip.aspectRatio} · {exportResult?.size_bytes ? `${(exportResult.size_bytes / (1024 * 1024)).toFixed(1)} MB` : 'Optimized MP4'}
                  </div>
                </div>
              </div>

              {exportResult?.video_url && (
                <a
                  href={`${API_BASE}${exportResult.video_url}?download=${encodeURIComponent(`shortsflow-clip-${clip.number}.mp4`)}`}
                  download={`shortsflow-clip-${clip.number}.mp4`}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full py-2.5 rounded-xl bg-[#4edea3] hover:bg-[#3ecb92] text-[#003824] font-bold text-[13px] flex items-center justify-center gap-2 shadow-lg transition-transform active:scale-[0.99]"
                >
                  <Download className="w-4 h-4 stroke-[2.5]" />
                  <span>Download Video (MP4)</span>
                </a>
              )}
            </div>
          )}

          {/* Export Sidecar Files */}
          <div className="border-t border-[#4a4455]/20 pt-4 flex items-center justify-between">
            <span className="text-[11px] text-[#958da1]">Raw Assets & Metadata:</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleDownloadSrt}
                className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4] text-[11px] font-mono flex items-center gap-1.5 transition-colors"
              >
                <FileText className="w-3.5 h-3.5 text-[#d2bbff]" />
                <span>.SRT Subtitles</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadManifest}
                className="px-2.5 py-1 rounded bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] hover:text-[#e5e1e4] text-[11px] font-mono flex items-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#4edea3]" />
                <span>.JSON Spec</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#4a4455]/30 flex items-center justify-end gap-2 bg-[#161517]">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-[12px] text-[#958da1] hover:text-[#e5e1e4] hover:bg-[#201f22]"
          >
            {done ? 'Close' : 'Cancel'}
          </button>
          {!done && (
            <button
              type="button"
              disabled={rendering}
              onClick={handleStartRender}
              className="px-5 py-2 rounded-xl bg-[#7c3aed] hover:bg-[#6d28d9] text-[#ede0ff] text-[13px] font-semibold flex items-center gap-2 shadow-lg disabled:opacity-50 transition-all"
            >
              <Sparkles className="w-4 h-4 text-[#d2bbff]" />
              <span>{rendering ? 'Rendering with FFmpeg...' : 'Render & Export Studio Clip'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
