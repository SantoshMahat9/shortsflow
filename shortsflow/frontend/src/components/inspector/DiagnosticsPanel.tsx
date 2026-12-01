import React from 'react';
import { BarChart3, Columns2, Crop, Gamepad2, Maximize, User } from 'lucide-react';
import { ClipData } from '../../types/studio';
import { CAPTION_FONTS } from '../../data/captionPresets';
import { editedDuration, isWordKept, KeepRange, mapTime } from '../../utils/timeline';

interface DiagnosticsPanelProps {
  clip: ClipData;
  keeps: KeepRange[];
  onEdit: (patch: Partial<ClipData>) => void;
  onOpenPresets: () => void;
}

export const DiagnosticsPanel: React.FC<DiagnosticsPanelProps> = ({ clip, keeps, onEdit, onOpenPresets }) => {
  // Everything below is measured from the edited clip; nothing is predicted.
  const words = clip.segments.flatMap((seg) => seg.words).filter((w) => isWordKept(w, keeps));
  const duration = editedDuration(keeps);
  const starts = words.map((w) => mapTime(w.start, keeps));
  const ends = words.map((w) => mapTime(w.end, keeps));
  const longestPause = starts.slice(1).reduce((max, start, i) => Math.max(max, start - ends[i]), 0);
  const stats = [
    { label: 'FINAL LENGTH', value: `${duration.toFixed(1)}s` },
    { label: 'SPEAKING PACE', value: duration > 0 ? `${Math.round(words.length / (duration / 60))} words/min` : '-' },
    { label: 'WORDS IN FIRST 3S', value: String(starts.filter((t) => t <= 3).length) },
    { label: 'LONGEST GAP IN SPEECH', value: `${longestPause.toFixed(1)}s` },
  ];

  return (
    <section
      aria-label="Clip stats and styling controls"
      className="col-span-12 xl:col-span-4 flex flex-col gap-3 bg-[#1c1b1d] rounded-xl p-4 ring-1 ring-[#4a4455]/20"
    >
      <div className="p-4 rounded-xl bg-[#201f22] flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-[18px] h-[18px] text-[#4edea3]" />
            <h3 className="font-[var(--font-display)] text-[16px] font-semibold text-[#e5e1e4]">Clip stats</h3>
          </div>
          <span className="font-mono text-[13px] font-bold text-[#4edea3] tabular-nums">
            {clip.viralityScore > 0 ? `Score ${clip.viralityScore}/100` : 'Manual pick'}
          </span>
        </div>
        {clip.reason && <p className="text-[12px] leading-relaxed text-[#ccc3d8]">{clip.reason}</p>}
        <div className="grid grid-cols-2 gap-2">
          {stats.map((stat) => (
            <div key={stat.label} className="p-2.5 rounded-lg bg-[#0e0e10] flex flex-col gap-0.5">
              <span className="font-mono text-[10px] text-[#958da1]">{stat.label}</span>
              <span className="text-[14px] text-[#e5e1e4] font-semibold tabular-nums">{stat.value}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Auto-Reframer */}
      <div className="p-4 rounded-xl bg-[#201f22] flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="font-[var(--font-display)] text-[16px] font-semibold text-[#e5e1e4]">
            Layout
          </h3>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] text-[#ccc3d8]">Changing the layout re-renders the preview</span>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'auto-follow', label: 'Face tracking', icon: User },
                { id: 'gaming', label: 'Gaming', icon: Gamepad2 },
                { id: 'split', label: 'Two speakers', icon: Columns2 },
                { id: 'fit', label: 'Fit + blur', icon: Maximize },
                { id: 'manual', label: 'Manual', icon: Crop },
              ] as const
            ).map((mode) => {
              const Icon = mode.icon;
              const active = clip.reframeMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => onEdit({ reframeMode: mode.id })}
                  className={`p-2 rounded-lg text-[11px] font-medium flex flex-col items-center gap-1 transition-all whitespace-nowrap ${
                    active
                      ? 'bg-[#7c3aed] text-[#ede0ff] shadow-sm'
                      : 'bg-[#0e0e10] text-[#ccc3d8] hover:text-[#e5e1e4] hover:bg-[#2a2a2c]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{mode.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {clip.reframeMode === 'manual' && (
          <label className="flex items-center gap-3 text-[11px] text-[#ccc3d8]">
            Left
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={clip.manualCenterX}
              onChange={(e) => onEdit({ manualCenterX: Number(e.target.value) })}
              aria-label="Crop position"
              className="flex-1 accent-[#d2bbff] cursor-pointer"
            />
            Right
          </label>
        )}
        {clip.aspectRatio !== '9:16' && (clip.reframeMode === 'split' || clip.reframeMode === 'gaming') && (
          <p className="text-[11px] text-amber-300">Stacked layouts need 9:16, so this size uses Fit + blur.</p>
        )}

        <div className="flex items-center justify-between pt-1">
          <span className="text-[12px] text-[#e5e1e4]">Output Aspect Ratio</span>
          <div className="flex items-center gap-1 p-0.5 bg-[#0e0e10] rounded-md">
            {(['9:16', '1:1', '16:9'] as const).map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => onEdit({ aspectRatio: ratio })}
                className={`px-2 py-0.5 rounded font-mono text-[11px] transition-colors ${
                  clip.aspectRatio === ratio
                    ? 'bg-[#2a2a2c] text-[#d2bbff] font-semibold'
                    : 'text-[#958da1] hover:text-[#e5e1e4]'
                }`}
              >
                {ratio}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Caption Styling */}
      <div className="p-4 rounded-xl bg-[#201f22] flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="font-[var(--font-display)] text-[16px] font-semibold text-[#e5e1e4]">
            Caption Styling
          </h3>
          <button
            type="button"
            onClick={onOpenPresets}
            className="text-[11px] text-[#d2bbff] hover:underline font-medium whitespace-nowrap"
          >
            Browse presets
          </button>
        </div>

        <label className="flex flex-col gap-1 text-[11px] text-[#958da1]">
          Captions
          <select
            value={clip.subtitleMode === 'original' ? 'original' : 'replace'}
            onChange={(e) => onEdit({ subtitleMode: e.target.value as ClipData['subtitleMode'] })}
            className="w-full px-2.5 py-1.5 rounded-lg bg-[#0e0e10] text-[#e5e1e4] text-[12px] focus:outline-none focus:ring-1 focus:ring-[#d2bbff]"
          >
            <option value="replace">New captions (hide the video's own)</option>
            <option value="original">Keep the video's own captions</option>
          </select>
        </label>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex flex-col gap-1">
            <label htmlFor="typeface-select" className="text-[11px] text-[#958da1]">
              Typeface
            </label>
            <select
              id="typeface-select"
              value={clip.typeface}
              onChange={(e) => onEdit({ typeface: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#0e0e10] text-[#e5e1e4] text-[12px] focus:outline-none focus:ring-1 focus:ring-[#d2bbff]"
            >
              <option value="">Template font</option>
              {CAPTION_FONTS.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-[#958da1]">Text Case</span>
            <div className="flex items-center gap-1 h-[32px]">
              <button
                type="button"
                onClick={() => onEdit({ textCase: clip.textCase === 'uppercase' ? null : 'uppercase' })}
                className={`flex-1 h-full rounded text-[11px] transition-colors ${
                  clip.textCase === 'uppercase'
                    ? 'bg-[#2a2a2c] text-[#d2bbff] font-bold'
                    : 'bg-[#0e0e10] text-[#958da1] hover:text-[#e5e1e4]'
                }`}
              >
                ALL CAPS
              </button>
              <button
                type="button"
                onClick={() => onEdit({ textCase: clip.textCase === 'title' ? null : 'title' })}
                className={`flex-1 h-full rounded text-[11px] transition-colors ${
                  clip.textCase === 'title'
                    ? 'bg-[#2a2a2c] text-[#d2bbff] font-bold'
                    : 'bg-[#0e0e10] text-[#958da1] hover:text-[#e5e1e4]'
                }`}
              >
                As spoken
              </button>
            </div>
          </div>
        </div>

        {/* Keyword Highlight Palette */}
        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] text-[#958da1]">Spoken-word colour</span>
          <div className="flex items-center gap-2">
            {(
              [
                { id: 'yellow', cls: 'bg-yellow-400', title: 'Neon Yellow' },
                { id: 'emerald', cls: 'bg-[#4edea3]', title: 'Emerald' },
                { id: 'violet', cls: 'bg-[#d2bbff]', title: 'Violet' },
                { id: 'cyan', cls: 'bg-cyan-400', title: 'Cyan' },
                { id: 'pink', cls: 'bg-pink-500', title: 'Hot Pink' },
              ] as const
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                title={c.title}
                aria-label={c.title}
                onClick={() => onEdit({ keywordHighlight: clip.keywordHighlight === c.id ? null : c.id })}
                className={`w-5 h-5 rounded-full ${c.cls} hover:scale-110 transition-transform ${
                  clip.keywordHighlight === c.id ? 'ring-2 ring-white/80' : ''
                }`}
              />
            ))}
          </div>
        </div>

      </div>
    </section>
  );
};
