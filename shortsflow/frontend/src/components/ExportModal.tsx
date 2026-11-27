import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileText, Film, Sparkles, X } from 'lucide-react';
import { ClipData } from '../types/studio';

interface ExportModalProps {
  isOpen: boolean;
  clip: ClipData;
  onCompleteRender: (minutesUsed: number) => void;
  onClose: () => void;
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
  const [resolution, setResolution] = useState<'4K' | '1080p'>('4K');
  const [fps, setFps] = useState<'60' | '30'>('60');
  const [burnCaptions, setBurnCaptions] = useState(true);
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setRendering(false);
      setProgress(0);
      setDone(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!rendering) return;
    const timer = window.setInterval(() => {
      setProgress((prev) => {
        if (prev >= 100) {
          window.clearInterval(timer);
          setRendering(false);
          setDone(true);
          onCompleteRender(1);
          return 100;
        }
        return prev + 12;
      });
    }, 180);
    return () => window.clearInterval(timer);
  }, [rendering, onCompleteRender]);

  if (!isOpen) return null;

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
    a.download = `peakcut-clip-${clip.number}.srt`;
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
    a.download = `peakcut-clip-${clip.number}-render-spec.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl bg-[#1c1b1d] ring-1 ring-[#4a4455]/60 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#4a4455]/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#d2bbff]" />
            <h2 className="font-[var(--font-display)] text-[17px] font-semibold text-[#e5e1e4]">
              Export Clip {clip.number} ({clip.aspectRatio})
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

        <div className="p-6 flex flex-col gap-5">
          <div className="p-3.5 rounded-xl bg-[#201f22] flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Film className="w-5 h-5 text-[#4edea3]" />
              <div>
                <div className="text-[13px] font-semibold text-[#e5e1e4]">{clip.title}</div>
                <div className="font-mono text-[11px] text-[#958da1] tabular-nums">
                  Trim: {clip.trimStart.toFixed(1)}s – {clip.trimEnd.toFixed(1)}s · {clip.presetName}
                </div>
              </div>
            </div>
            <span className="font-mono text-[12px] font-semibold text-[#4edea3] tabular-nums">
              {clip.viralityScore.toFixed(1)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] text-[#958da1]">Resolution</label>
              <div className="flex gap-1.5">
                {(['4K', '1080p'] as const).map((res) => (
                  <button
                    key={res}
                    type="button"
                    onClick={() => setResolution(res)}
                    className={`flex-1 py-2 rounded-lg text-[12px] font-medium transition-colors ${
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
                {(['60', '30'] as const).map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setFps(rate)}
                    className={`flex-1 py-2 rounded-lg text-[12px] font-mono transition-colors ${
                      fps === rate
                        ? 'bg-[#7c3aed] text-[#ede0ff]'
                        : 'bg-[#201f22] text-[#ccc3d8] hover:bg-[#2a2a2c]'
                    }`}
                  >
                    {rate} FPS
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between p-3 rounded-xl bg-[#201f22]">
            <div>
              <div className="text-[13px] text-[#e5e1e4] font-medium">Burn-in Dynamic Captions</div>
              <div className="text-[11px] text-[#958da1]">
                Embed {clip.presetName} animated subtitles into MP4
              </div>
            </div>
            <button
              type="button"
              onClick={() => setBurnCaptions((v) => !v)}
              aria-pressed={burnCaptions}
              className={`w-10 h-5 rounded-full p-0.5 flex items-center transition-colors ${
                burnCaptions ? 'bg-[#d2bbff] justify-end' : 'bg-[#353437] justify-start'
              }`}
            >
              <span className="w-4 h-4 rounded-full bg-[#3f008e]" />
            </button>
          </div>

          {rendering && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[#ccc3d8]">Encoding {resolution} {fps}fps master...</span>
                <span className="font-mono text-[#4edea3] tabular-nums">{Math.min(100, progress)}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#353437] overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#7c3aed] to-[#4edea3] transition-all duration-150"
                  style={{ width: `${Math.min(100, progress)}%` }}
                />
              </div>
            </div>
          )}

          {done && (
            <div className="p-3.5 rounded-xl bg-[#007650]/25 ring-1 ring-[#4edea3]/40 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[#4edea3] text-[13px] font-medium">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Render complete ({resolution} · {fps} FPS)</span>
              </div>
              <button
                type="button"
                onClick={handleDownloadManifest}
                className="px-3 py-1.5 rounded-lg bg-[#4edea3] text-[#003824] text-[12px] font-semibold flex items-center gap-1.5 hover:opacity-90 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Save Render Spec
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={handleDownloadSrt}
              className="px-3.5 py-2 rounded-lg bg-[#201f22] hover:bg-[#2a2a2c] text-[#ccc3d8] text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileText className="w-4 h-4 text-[#d2bbff]" />
              Download .SRT
            </button>

            <button
              type="button"
              disabled={rendering}
              onClick={() => {
                setDone(false);
                setProgress(0);
                setRendering(true);
              }}
              className="px-5 py-2 rounded-lg bg-[#7c3aed] hover:bg-[#732ee4] disabled:opacity-60 text-[#ede0ff] text-[13px] font-semibold shadow-[0_0_16px_rgba(124,58,237,0.35)] transition-all whitespace-nowrap"
            >
              {rendering ? 'Rendering...' : done ? 'Render Again' : `Start ${resolution} Render`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
