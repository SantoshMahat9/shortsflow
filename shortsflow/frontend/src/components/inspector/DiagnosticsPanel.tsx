import React, { useMemo, useState } from 'react';
import { Columns2, Crop, TrendingUp, User } from 'lucide-react';
import {
  AspectRatioMode,
  ClipData,
  HighlightColor,
  ReframeMode,
  TextCaseMode,
} from '../../types/studio';
import { calculateClipDiagnostics } from '../../utils/diagnosticsEngine';

interface DiagnosticsPanelProps {
  clip: ClipData;
  playhead: number;
  onChangeReframeMode: (mode: ReframeMode) => void;
  onChangeAspectRatio: (ratio: AspectRatioMode) => void;
  onChangeTypeface: (font: string) => void;
  onChangeTextCase: (textCase: TextCaseMode) => void;
  onChangeKeywordHighlight: (color: HighlightColor) => void;
  onToggleAutoEmojis: () => void;
  onOpenPresets: () => void;
}

export const DiagnosticsPanel: React.FC<DiagnosticsPanelProps> = ({
  clip,
  playhead,
  onChangeReframeMode,
  onChangeAspectRatio,
  onChangeTypeface,
  onChangeTextCase,
  onChangeKeywordHighlight,
  onToggleAutoEmojis,
  onOpenPresets,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const diag = useMemo(() => calculateClipDiagnostics(clip), [clip]);

  // Build smooth SVG points from calculated retentionCurve
  const curveSvg = useMemo(() => {
    const pts = diag.retentionCurve;
    const width = 200;
    const height = 40;
    const step = width / Math.max(1, pts.length - 1);
    const coords = pts.map((val, idx) => ({
      x: idx * step,
      y: Math.max(3, Math.min(36, 40 - (val / 100) * 35)),
      val,
    }));

    const linePath = coords
      .map((p, idx) => (idx === 0 ? `M ${p.x} ${p.y}` : `L ${p.x} ${p.y}`))
      .join(' ');
    const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

    const ratio = Math.min(1, Math.max(0, playhead / Math.max(0.1, clip.duration)));
    const markerIdx = Math.min(coords.length - 1, Math.round(ratio * (coords.length - 1)));
    const activeCoord = hoverIdx !== null ? coords[hoverIdx] : coords[markerIdx];

    return { coords, linePath, areaPath, activeCoord };
  }, [diag.retentionCurve, clip.duration, playhead, hoverIdx]);

  return (
    <section
      aria-label="Virality diagnostics and styling controls"
      className="col-span-12 xl:col-span-4 flex flex-col gap-3 bg-[#1c1b1d] rounded-xl p-4 ring-1 ring-[#4a4455]/20"
    >
      {/* Hook Diagnostics */}
      <div className="p-4 rounded-xl bg-[#201f22] flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-[18px] h-[18px] text-[#4edea3]" />
            <h3 className="font-[var(--font-display)] text-[16px] font-semibold text-[#e5e1e4]">
              Hook Diagnostics
            </h3>
          </div>
          <span className="font-mono text-[13px] font-bold text-[#4edea3] tabular-nums">
            {diag.hookScore} / 100
          </span>
        </div>

        <p className="text-[12px] leading-relaxed text-[#ccc3d8]">{diag.hookSummary}</p>

        {/* Predicted Retention Sparkline */}
        <div className="flex flex-col gap-1.5 pt-1">
          <div className="flex items-center justify-between text-[#958da1] font-mono text-[10px]">
            <span>PREDICTED RETENTION</span>
            <span className="text-[#4edea3]">
              {hoverIdx !== null
                ? `${curveSvg.coords[hoverIdx].val}% at ${Math.round(
                    (hoverIdx / (curveSvg.coords.length - 1)) * clip.duration
                  )}s`
                : diag.retentionDeltaLabel}
            </span>
          </div>

          <div className="w-full h-14 bg-[#0e0e10] rounded-lg p-2 flex items-center relative">
            <svg
              className="w-full h-full overflow-visible"
              preserveAspectRatio="none"
              viewBox="0 0 200 40"
              onMouseLeave={() => setHoverIdx(null)}
            >
              <defs>
                <linearGradient id={`curveGlow-${clip.id}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#4edea3" stopOpacity="0.35" />
                  <stop offset="100%" stopColor="#4edea3" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={curveSvg.areaPath} fill={`url(#curveGlow-${clip.id})`} />
              <path
                d={curveSvg.linePath}
                fill="none"
                stroke="#4edea3"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="2"
              />
              {curveSvg.coords.map((pt, idx) => (
                <circle
                  key={idx}
                  cx={pt.x}
                  cy={pt.y}
                  r="6"
                  fill="transparent"
                  className="cursor-crosshair"
                  onMouseEnter={() => setHoverIdx(idx)}
                />
              ))}
              {curveSvg.activeCoord && (
                <circle
                  cx={curveSvg.activeCoord.x}
                  cy={curveSvg.activeCoord.y}
                  r="3.2"
                  fill="#ffffff"
                  stroke="#4edea3"
                  strokeWidth="1.5"
                />
              )}
            </svg>
          </div>
        </div>

        {/* Metric Grid */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <div className="p-2.5 rounded-lg bg-[#0e0e10] flex flex-col gap-0.5">
            <span className="font-mono text-[10px] text-[#958da1]">PACING SPEED</span>
            <span className="font-[var(--font-display)] text-[14px] text-[#e5e1e4] font-semibold tabular-nums">
              {diag.pacingWpm} WPM{' '}
              <span className="text-[#4edea3] text-[11px] font-normal">
                ({diag.pacingLabel})
              </span>
            </span>
          </div>
          <div className="p-2.5 rounded-lg bg-[#0e0e10] flex flex-col gap-0.5">
            <span className="font-mono text-[10px] text-[#958da1]">REWATCH FACTOR</span>
            <span className="font-[var(--font-display)] text-[14px] text-[#e5e1e4] font-semibold tabular-nums">
              {diag.rewatchLabel}{' '}
              <span className="text-[#d2bbff] text-[11px] font-normal">
                ({diag.rewatchScore.toFixed(1)} / 10)
              </span>
            </span>
          </div>
        </div>
      </div>

      {/* Auto-Reframer */}
      <div className="p-4 rounded-xl bg-[#201f22] flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="font-[var(--font-display)] text-[16px] font-semibold text-[#e5e1e4]">
            Auto-Reframer
          </h3>
          <span className="font-mono text-[11px] text-[#d2bbff]">Active Tracking</span>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] text-[#ccc3d8]">Speaker Focus Mode</span>
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'auto-follow', label: 'Auto-Follow', icon: User },
                { id: 'split', label: '2-Host Split', icon: Columns2 },
                { id: 'manual', label: 'Manual', icon: Crop },
              ] as const
            ).map((mode) => {
              const Icon = mode.icon;
              const active = clip.reframeMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => onChangeReframeMode(mode.id)}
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

        <div className="flex items-center justify-between pt-1">
          <span className="text-[12px] text-[#e5e1e4]">Output Aspect Ratio</span>
          <div className="flex items-center gap-1 p-0.5 bg-[#0e0e10] rounded-md">
            {(['9:16', '1:1', '16:9'] as const).map((ratio) => (
              <button
                key={ratio}
                type="button"
                onClick={() => onChangeAspectRatio(ratio)}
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
            Browse 24 Presets
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex flex-col gap-1">
            <label htmlFor="typeface-select" className="text-[11px] text-[#958da1]">
              Typeface
            </label>
            <select
              id="typeface-select"
              value={clip.typeface}
              onChange={(e) => onChangeTypeface(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-[#0e0e10] text-[#e5e1e4] text-[12px] focus:outline-none focus:ring-1 focus:ring-[#d2bbff]"
            >
              <option>Plus Jakarta Sans</option>
              <option>Montserrat Black</option>
              <option>Beast Bold</option>
              <option>Futura Heavy</option>
            </select>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-[#958da1]">Text Case</span>
            <div className="flex items-center gap-1 h-[32px]">
              <button
                type="button"
                onClick={() => onChangeTextCase('uppercase')}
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
                onClick={() => onChangeTextCase('title')}
                className={`flex-1 h-full rounded text-[11px] transition-colors ${
                  clip.textCase === 'title'
                    ? 'bg-[#2a2a2c] text-[#d2bbff] font-bold'
                    : 'bg-[#0e0e10] text-[#958da1] hover:text-[#e5e1e4]'
                }`}
              >
                Title
              </button>
            </div>
          </div>
        </div>

        {/* Keyword Highlight Palette */}
        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] text-[#958da1]">Keyword Highlight</span>
          <div className="flex items-center gap-2">
            {(
              [
                { id: 'yellow', cls: 'bg-yellow-400', title: 'Neon Yellow' },
                { id: 'emerald', cls: 'bg-[#4edea3]', title: 'Emerald' },
                { id: 'cyan', cls: 'bg-cyan-400', title: 'Cyan' },
                { id: 'pink', cls: 'bg-pink-500', title: 'Hot Pink' },
              ] as const
            ).map((c) => (
              <button
                key={c.id}
                type="button"
                title={c.title}
                aria-label={c.title}
                onClick={() => onChangeKeywordHighlight(c.id)}
                className={`w-5 h-5 rounded-full ${c.cls} hover:scale-110 transition-transform ${
                  clip.keywordHighlight === c.id ? 'ring-2 ring-white/80' : ''
                }`}
              />
            ))}
          </div>
        </div>

        {/* Auto-Insert Emojis Switch */}
        <div className="flex items-center justify-between pt-1">
          <div className="flex flex-col">
            <span className="text-[12px] text-[#e5e1e4]">Auto-Insert Emojis</span>
            <span className="text-[10px] text-[#958da1]">
              Places contextual icons on hooks
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={clip.autoInsertEmojis}
            onClick={onToggleAutoEmojis}
            className={`w-10 h-5 rounded-full flex items-center p-0.5 transition-colors ${
              clip.autoInsertEmojis
                ? 'bg-[#d2bbff] justify-end'
                : 'bg-[#353437] justify-start'
            }`}
          >
            <span className="w-4 h-4 rounded-full bg-[#3f008e]" />
          </button>
        </div>
      </div>
    </section>
  );
};
