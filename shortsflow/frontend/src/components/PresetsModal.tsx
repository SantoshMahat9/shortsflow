import React, { useMemo, useState } from 'react';
import { Check, X } from 'lucide-react';
import { CAPTION_PRESETS, TEMPLATE_LOOK } from '../data/captionPresets';
import { CaptionPreset, HighlightColor } from '../types/studio';

interface PresetsModalProps {
  isOpen: boolean;
  activePresetName: string;
  onSelectPreset: (preset: CaptionPreset) => void;
  onClose: () => void;
}

const COLOR_MAP: Record<HighlightColor, string> = {
  yellow: 'text-yellow-300',
  emerald: 'text-[#4edea3]',
  violet: 'text-[#d2bbff]',
  cyan: 'text-cyan-300',
  pink: 'text-pink-400',
};

export const PresetsModal: React.FC<PresetsModalProps> = ({
  isOpen,
  activePresetName,
  onSelectPreset,
  onClose,
}) => {
  const [category, setCategory] = useState<'All' | CaptionPreset['category']>('All');

  const filtered = useMemo(() => {
    if (category === 'All') return CAPTION_PRESETS;
    return CAPTION_PRESETS.filter((p) => p.category === category);
  }, [category]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
      <div className="w-full max-w-4xl max-h-[85vh] rounded-2xl bg-[#1c1b1d] ring-1 ring-[#4a4455]/60 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#4a4455]/30 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-[var(--font-display)] text-[18px] font-semibold text-[#e5e1e4]">
              Caption Style Presets ({CAPTION_PRESETS.length})
            </h2>
            <p className="text-[12px] text-[#958da1]">
              Select a kinetic subtitle template to apply to the current clip
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close presets browser"
            className="p-2 rounded-lg text-[#958da1] hover:text-[#e5e1e4] hover:bg-[#2a2a2c]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="px-6 py-3 border-b border-[#4a4455]/20 flex items-center gap-2 overflow-x-auto">
          {(['All', 'Templates', 'Styles'] as const).map(
            (cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 rounded-lg text-[12px] font-medium whitespace-nowrap transition-colors ${
                  category === cat
                    ? 'bg-[#7c3aed] text-[#ede0ff]'
                    : 'bg-[#201f22] text-[#ccc3d8] hover:bg-[#2a2a2c]'
                }`}
              >
                {cat}
              </button>
            )
          )}
        </div>

        {/* Preset Cards */}
        <div className="p-6 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((preset) => {
            const isSelected = preset.name === activePresetName;
            const look = TEMPLATE_LOOK[preset.template];
            const upper = preset.textCase ? preset.textCase === 'uppercase' : look.uppercase;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  onSelectPreset(preset);
                  onClose();
                }}
                className={`p-4 rounded-xl text-left transition-all flex flex-col justify-between gap-3 ${
                  isSelected
                    ? 'bg-[#2a2a2c] ring-2 ring-[#d2bbff] shadow-[0_0_16px_rgba(124,58,237,0.3)]'
                    : 'bg-[#201f22] hover:bg-[#2a2a2c] ring-1 ring-[#4a4455]/30'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-[13px] font-semibold text-[#e5e1e4]">{preset.name}</span>
                  {isSelected ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#4edea3] font-medium">
                      <Check className="w-3.5 h-3.5" /> Active
                    </span>
                  ) : (
                    <span className="text-[11px] text-[#958da1]">{preset.category}</span>
                  )}
                </div>

                {/* Mini Live Preview Box */}
                <div className="w-full py-4 px-3 rounded-lg bg-[#0e0e10] flex items-center justify-center gap-1.5">
                  {['Watch', 'this', 'moment'].map((w, idx) => (
                    <span
                      key={w}
                      style={{
                        fontFamily: preset.typeface || 'DejaVu Sans, Arial, sans-serif',
                        color: idx === 2 && !preset.highlightColor ? look.color : undefined,
                        backgroundColor: look.box ? '#7C3AED' : undefined,
                      }}
                      className={`px-0.5 text-[16px] font-extrabold tracking-tight ${upper ? 'uppercase' : ''} ${
                        idx === 2 && preset.highlightColor ? COLOR_MAP[preset.highlightColor] : 'text-[#e5e1e4]'
                      }`}
                    >
                      {w}
                    </span>
                  ))}
                </div>

                <div className="flex items-center justify-between text-[11px] text-[#958da1]">
                  <span>{preset.typeface || 'Template font'}</span>
                  <span>{upper ? 'ALL CAPS' : 'As spoken'}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
