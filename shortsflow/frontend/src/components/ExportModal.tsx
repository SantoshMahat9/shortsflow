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
import { captionGroups, editedDuration, keepRanges } from '../utils/timeline';

interface ExportModalProps {
  isOpen: boolean;
  clip: ClipData;
  onSaveClip: (clip: ClipData) => Promise<void>;
  onCompleteRender: () => void;
  onClose: () => void;
}

function toSrtTime(sec: number): string {
  const total = Math.round(sec * 1000);
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const ms = total % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(
    2,
    '0'
  )},${String(ms).padStart(3, '0')}`;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  clip,
  onSaveClip,
  onCompleteRender,
  onClose,
}) => {
  const [resolution, setResolution] = useState<'4K' | '1080p'>('1080p');
  const [fps, setFps] = useState<'60' | '30'>('30');
  const [burnCaptions, setBurnCaptions] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [done, setDone] = useState(false);
  const [exportResult, setExportResult] = useState<StudioExportResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const keeps = keepRanges(clip);
  const finalDuration = editedDuration(keeps);

  useEffect(() => {
    if (!isOpen) {
      setRendering(false);
      setDone(false);
      setExportResult(null);
      setErrorMessage(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleStartRender = async () => {
    setRendering(true);
    setErrorMessage(null);
    try {
      await onSaveClip(clip); // keep the edits that produced this export
      const res = await exportStudioClip(clip.id, {
        aspect_ratio: clip.aspectRatio,
        resolution,
        fps: Number(fps),
        burn_captions: burnCaptions,
        subtitle_mode: clip.subtitleMode,
        trim_start: clip.trimStart,
        trim_end: clip.trimEnd,
        reframe_mode: clip.reframeMode,
        manual_center_x: clip.manualCenterX,
        caption_preset: clip.template,
        caption_style: {
          primaryAccent: clip.keywordHighlight,
          defaultTextCase: clip.textCase,
          defaultTypeface: clip.typeface || null,
        },
        cuts: clip.cuts.map((c) => ({ start: c.start, end: c.end })),
        // Edited transcript; the backend drops words inside cuts and re-times the rest.
        words: clip.segments.flatMap((seg) =>
          seg.words.map((w) => ({ word: w.text, start: w.start, end: w.end, highlight: w.highlight }))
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

      setExportResult(res);
      setDone(true);
      setRendering(false);
      onCompleteRender();
    } catch (err: any) {
      setRendering(false);
      setErrorMessage(err.message || 'Render failed. Please try again.');
    }
  };

  const handleDownloadSrt = () => {
    // One cue per on-screen caption line, timed to the edited video.
    const lines = captionGroups(clip, keeps).flatMap((group, i) => [
      String(i + 1),
      `${toSrtTime(group[0].start)} --> ${toSrtTime(group[group.length - 1].end)}`,
      group.map((w) => (clip.textCase === 'uppercase' ? w.text.toUpperCase() : w.text)).join(' '),
      '',
    ]);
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
      cuts: clip.cuts,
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
                  {finalDuration.toFixed(1)}s after edits ({clip.cuts.length} cuts) · {clip.presetName}
                </div>
              </div>
            </div>
            <span className="font-mono text-[12px] font-semibold text-[#4edea3] tabular-nums">
              {clip.viralityScore > 0 ? `Score ${clip.viralityScore}` : 'Manual pick'}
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
              <span className="text-[13px] text-[#e5e1e4] font-medium flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 text-[#4edea3] animate-spin" />
                Rendering {finalDuration.toFixed(0)}s at {resolution}, {fps} fps...
              </span>
              <span className="text-[11px] text-[#958da1] text-center">
                This usually takes about as long as the clip itself. 4K and 60 fps take longer.
              </span>
            </div>
          )}

          {/* Render Completed View */}
          {done && (
            <div className="py-4 flex flex-col gap-4 animate-fade-in">
              <div className="p-4 rounded-xl bg-[#007650]/20 border border-[#4edea3]/30 flex items-center gap-3">
                <CheckCircle2 className="w-6 h-6 text-[#4edea3] shrink-0" />
                <div>
                  <div className="text-[13px] font-semibold text-[#e5e1e4]">Export ready</div>
                  <div className="text-[11px] text-[#ccc3d8]">
                    {resolution} @ {fps}fps · {clip.aspectRatio} · {exportResult?.size_bytes ? `${(exportResult.size_bytes / (1024 * 1024)).toFixed(1)} MB` : 'Optimized MP4'}
                  </div>
                  <div className="text-[11px] text-[#ccc3d8]">
                    Clip Studio now uses this version for download and publishing.
                  </div>
                </div>
              </div>

              {exportResult?.video_url && (
                <a
                  href={`${API_BASE}${exportResult.video_url}?download=${encodeURIComponent(`shortsflow-clip-${clip.number}.mp4`)}&v=${exportResult.size_bytes}`}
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
              disabled={rendering || keeps.length === 0}
              onClick={handleStartRender}
              className="px-5 py-2 rounded-xl bg-[#7c3aed] hover:bg-[#6d28d9] text-[#ede0ff] text-[13px] font-semibold flex items-center gap-2 shadow-lg disabled:opacity-50 transition-all"
            >
              <Sparkles className="w-4 h-4 text-[#d2bbff]" />
              <span>{rendering ? 'Rendering...' : 'Export clip'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
