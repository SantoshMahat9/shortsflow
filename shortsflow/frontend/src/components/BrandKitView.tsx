import React from 'react';
import { Check, Palette, ShieldCheck, Sparkles } from 'lucide-react';
import { BrandKitConfig, HighlightColor } from '../types/studio';

interface BrandKitViewProps {
  brandKit: BrandKitConfig;
  onUpdateBrandKit: (next: BrandKitConfig) => void;
  onApplyToAllClips: () => void;
  /** Backend save status shown under the title. */
  saveStatus?: 'idle' | 'saving' | 'saved' | 'error';
}

const HIGHLIGHT_OPTIONS: { id: HighlightColor; label: string; cls: string }[] = [
  { id: 'emerald', label: 'Emerald', cls: 'bg-[#4edea3]' },
  { id: 'yellow', label: 'Neon Yellow', cls: 'bg-yellow-400' },
  { id: 'violet', label: 'Violet', cls: 'bg-[#d2bbff]' },
  { id: 'cyan', label: 'Cyan', cls: 'bg-cyan-400' },
  { id: 'pink', label: 'Hot Pink', cls: 'bg-pink-500' },
];

export const BrandKitView: React.FC<BrandKitViewProps> = ({
  brandKit,
  onUpdateBrandKit,
  onApplyToAllClips,
  saveStatus = 'idle',
}) => {
  return (
    <div className="max-w-5xl mx-auto p-6 lg:p-8 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-[var(--font-display)] text-[26px] font-bold tracking-tight text-[#e5e1e4]">
            Brand Kit
          </h1>
          <p className="text-[14px] text-[#ccc3d8] mt-1">
            Saved automatically and applied to every new clip, re-render and Studio export.
          </p>
          <p className="text-[12px] mt-1 font-mono">
            {saveStatus === 'saving' && <span className="text-[#958da1]">Saving...</span>}
            {saveStatus === 'saved' && <span className="text-[#4edea3]">Saved</span>}
            {saveStatus === 'error' && <span className="text-red-400">Could not save; check that the backend is running</span>}
          </p>
        </div>

        <button
          type="button"
          onClick={onApplyToAllClips}
          className="px-4 py-2 rounded-lg bg-[#7c3aed] hover:bg-[#732ee4] text-[#ede0ff] text-[13px] font-semibold flex items-center gap-2 shadow-[0_0_16px_rgba(124,58,237,0.35)] whitespace-nowrap"
        >
          <Sparkles className="w-4 h-4" />
          <span>Sync Defaults to Inspector</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Controls */}
        <div className="lg:col-span-7 p-6 rounded-2xl bg-[#1c1b1d] ring-1 ring-[#4a4455]/25 flex flex-col gap-5">
          <div className="flex items-center gap-2 text-[#e5e1e4] font-[var(--font-display)] font-semibold text-[16px]">
            <Palette className="w-4 h-4 text-[#d2bbff]" />
            <span>Typography &amp; Caption Identity</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="bk-name" className="text-[12px] text-[#958da1]">
                Studio Name
              </label>
              <input
                id="bk-name"
                type="text"
                value={brandKit.brandName}
                onChange={(e) =>
                  onUpdateBrandKit({ ...brandKit, brandName: e.target.value })
                }
                className="px-3 py-2 rounded-lg bg-[#0e0e10] text-[#e5e1e4] text-[13px] ring-1 ring-[#4a4455]/35 focus:outline-none focus:ring-[#d2bbff]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="bk-font" className="text-[12px] text-[#958da1]">
                Default Caption Font
              </label>
              <select
                id="bk-font"
                value={brandKit.defaultTypeface}
                onChange={(e) =>
                  onUpdateBrandKit({ ...brandKit, defaultTypeface: e.target.value })
                }
                className="px-3 py-2 rounded-lg bg-[#0e0e10] text-[#e5e1e4] text-[13px] ring-1 ring-[#4a4455]/35 focus:outline-none focus:ring-[#d2bbff]"
              >
                <option value="">Template default (DejaVu Sans)</option>
                <option>Plus Jakarta Sans</option>
                <option>Montserrat Black</option>
                <option>Beast Bold</option>
                <option>Futura Heavy</option>
              </select>
              <span className="text-[11px] text-[#958da1]">
                The font must be installed on the machine running the backend, or captions fall back to a system font.
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[12px] text-[#958da1]">Primary Keyword Highlight</span>
            <div className="flex flex-wrap gap-2">
              {HIGHLIGHT_OPTIONS.map((opt) => {
                const active = brandKit.primaryAccent === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onUpdateBrandKit({ ...brandKit, primaryAccent: opt.id })
                    }
                    className={`px-3 py-1.5 rounded-lg text-[12px] flex items-center gap-2 transition-all ${
                      active
                        ? 'bg-[#2a2a2c] text-[#e5e1e4] ring-1 ring-[#d2bbff]'
                        : 'bg-[#0e0e10] text-[#958da1] hover:text-[#e5e1e4]'
                    }`}
                  >
                    <span className={`w-3.5 h-3.5 rounded-full ${opt.cls}`} />
                    <span>{opt.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-[#4edea3]" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="bk-handle" className="text-[12px] text-[#958da1]">
                Watermark Handle
              </label>
              <input
                id="bk-handle"
                type="text"
                value={brandKit.watermarkText}
                onChange={(e) =>
                  onUpdateBrandKit({ ...brandKit, watermarkText: e.target.value })
                }
                className="px-3 py-2 rounded-lg bg-[#0e0e10] text-[#e5e1e4] font-mono text-[12px] ring-1 ring-[#4a4455]/35 focus:outline-none focus:ring-[#d2bbff]"
              />
            </div>

            <div className="flex items-center justify-between p-3 rounded-xl bg-[#201f22]">
              <div>
                <div className="text-[13px] text-[#e5e1e4]">Show Watermark</div>
                <div className="text-[11px] text-[#958da1]">Top-right video badge</div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateBrandKit({
                    ...brandKit,
                    watermarkEnabled: !brandKit.watermarkEnabled,
                  })
                }
                className={`w-10 h-5 rounded-full p-0.5 flex items-center transition-colors ${
                  brandKit.watermarkEnabled
                    ? 'bg-[#4edea3] justify-end'
                    : 'bg-[#353437] justify-start'
                }`}
              >
                <span className="w-4 h-4 rounded-full bg-[#003824]" />
              </button>
            </div>
          </div>
        </div>

        {/* Live Brand Preview */}
        <div className="lg:col-span-5 p-6 rounded-2xl bg-[#1c1b1d] ring-1 ring-[#4a4455]/25 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[#e5e1e4]">Live Overlay Preview</span>
            <span className="font-mono text-[11px] text-[#4edea3] flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              {brandKit.safeZoneMarginPx}px Safe Zone
            </span>
          </div>

          <div className="relative h-64 rounded-xl bg-[#0e0e10] overflow-hidden flex flex-col items-center justify-center p-4 ring-1 ring-[#353437]">
            {brandKit.watermarkEnabled && (
              <div className="absolute top-3 right-3 px-2 py-0.5 rounded bg-[#201f22] font-mono text-[10px] text-[#ccc3d8]">
                {brandKit.watermarkText}
              </div>
            )}

            <div className="bg-[#1c1b1d]/90 px-4 py-2 rounded-xl flex items-center gap-2 shadow-xl">
              <span className="font-[var(--font-display)] text-[20px] font-extrabold text-[#e5e1e4]">
                {brandKit.defaultTextCase === 'uppercase' ? 'A' : 'A'}
              </span>
              <span
                className={`font-[var(--font-display)] text-[22px] font-black ${
                  brandKit.primaryAccent === 'emerald'
                    ? 'text-[#4edea3]'
                    : brandKit.primaryAccent === 'yellow'
                    ? 'text-yellow-300'
                    : brandKit.primaryAccent === 'cyan'
                    ? 'text-cyan-300'
                    : brandKit.primaryAccent === 'pink'
                    ? 'text-pink-400'
                    : 'text-[#d2bbff]'
                }`}
              >
                {brandKit.defaultTextCase === 'uppercase' ? 'HUNDRED-FOLD' : 'Hundred-Fold'}
              </span>
              <span className="font-[var(--font-display)] text-[20px] font-extrabold text-[#e5e1e4]">
                {brandKit.defaultTextCase === 'uppercase' ? 'LEAP!' : 'Leap!'}
              </span>
            </div>

            <div className="absolute bottom-0 inset-x-0 h-12 bg-[#7c3aed]/15 flex items-center justify-center">
              <span className="font-mono text-[9px] text-[#bea8ff] uppercase">
                Safe Action &amp; Title Boundary
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between text-[12px] text-[#958da1]">
            <span>Text Case</span>
            <div className="flex gap-1">
              {(['uppercase', 'title'] as const).map((tc) => (
                <button
                  key={tc}
                  type="button"
                  onClick={() => onUpdateBrandKit({ ...brandKit, defaultTextCase: tc })}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                    brandKit.defaultTextCase === tc
                      ? 'bg-[#2a2a2c] text-[#d2bbff]'
                      : 'bg-[#0e0e10] text-[#958da1]'
                  }`}
                >
                  {tc === 'uppercase' ? 'ALL CAPS' : 'Title'}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
