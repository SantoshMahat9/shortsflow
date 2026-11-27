import React, { useState } from 'react';
import { Volume2, Play, Plus, X } from 'lucide-react';
import { SfxMarker, SfxType } from '../../types/studio';
import { formatTimecode, playSfxPreview } from '../../utils/audioSynth';

interface SfxModalProps {
  isOpen: boolean;
  initialTime: number;
  duration: number;
  onClose: () => void;
  onAddSfx: (marker: Omit<SfxMarker, 'id'>) => void;
}

const SFX_OPTIONS: { type: SfxType; label: string; desc: string; color: string }[] = [
  { type: 'whoosh', label: 'Whoosh Hit', desc: 'Fast dynamic transition swoosh', color: 'text-violet-400 bg-violet-500/10' },
  { type: 'boom', label: 'Bass Boom', desc: 'Deep cinematic impact rumble', color: 'text-rose-400 bg-rose-500/10' },
  { type: 'rise', label: 'Tension Riser', desc: 'Ascending high-pass filter riser', color: 'text-amber-400 bg-amber-500/10' },
  { type: 'pop', label: 'Pop Accent', desc: 'Snappy bubble pop for text reveals', color: 'text-emerald-400 bg-emerald-500/10' },
  { type: 'tick', label: 'Subtle Tick', desc: 'Crisp percussive mechanical tick', color: 'text-cyan-400 bg-cyan-500/10' },
];

export const SfxModal: React.FC<SfxModalProps> = ({
  isOpen,
  initialTime,
  duration,
  onClose,
  onAddSfx,
}) => {
  const [selectedType, setSelectedType] = useState<SfxType>('whoosh');
  const [timestamp, setTimestamp] = useState<number>(Math.max(0, Math.min(duration, initialTime)));
  const [volume, setVolume] = useState<number>(0.85);

  if (!isOpen) return null;

  const handlePreview = (type: SfxType) => {
    playSfxPreview(type, volume);
  };

  const handleConfirm = () => {
    const selected = SFX_OPTIONS.find((s) => s.type === selectedType);
    onAddSfx({
      type: selectedType,
      label: selected?.label || 'SFX Hit',
      time: +timestamp.toFixed(2),
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-md rounded-2xl bg-[#1c1b1d] ring-1 ring-[#4a4455]/60 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#4a4455]/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Volume2 className="w-5 h-5 text-[#d2bbff]" />
            <h3 className="font-[var(--font-display)] text-[16px] font-semibold text-[#e5e1e4]">
              Insert Sound Effect (SFX)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-[#958da1] hover:text-[#e5e1e4] hover:bg-[#2a2a2c]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <label className="text-[12px] font-medium text-[#ccc3d8]">Choose Sound Preset</label>
            <div className="grid grid-cols-1 gap-2 max-h-48 overflow-y-auto pr-1">
              {SFX_OPTIONS.map((opt) => (
                <div
                  key={opt.type}
                  onClick={() => setSelectedType(opt.type)}
                  className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                    selectedType === opt.type
                      ? 'border-[#d2bbff] bg-[#2a2a2c] shadow-[0_0_12px_rgba(210,187,255,0.15)]'
                      : 'border-[#4a4455]/20 bg-[#201f22]/60 hover:bg-[#201f22]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePreview(opt.type);
                      }}
                      title="Preview sound"
                      className="p-1.5 rounded-lg bg-[#353437] hover:bg-[#4a4455] text-[#e5e1e4] hover:text-white transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                    </button>
                    <div>
                      <div className="text-[13px] font-semibold text-[#e5e1e4]">{opt.label}</div>
                      <div className="text-[11px] text-[#958da1]">{opt.desc}</div>
                    </div>
                  </div>
                  <span className={`text-[10px] px-2 py-0.5 rounded font-mono ${opt.color}`}>
                    {opt.type.toUpperCase()}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Time & Volume */}
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] text-[#958da1]">Playhead Time</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max={duration}
                  value={timestamp}
                  onChange={(e) => setTimestamp(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#201f22] text-[#e5e1e4] text-[13px] font-mono focus:outline-none focus:ring-1 focus:ring-[#d2bbff]"
                />
                <span className="text-[11px] font-mono text-[#958da1] shrink-0">
                  {formatTimecode(timestamp)}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] text-[#958da1]">Volume ({(volume * 100).toFixed(0)}%)</label>
              <input
                type="range"
                min="0.1"
                max="1.0"
                step="0.05"
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="w-full accent-[#d2bbff] h-1.5 cursor-pointer mt-2"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#4a4455]/30 flex items-center justify-end gap-2 bg-[#161517]">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg text-[12px] text-[#958da1] hover:text-[#e5e1e4] hover:bg-[#201f22]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="px-4 py-1.5 rounded-lg bg-[#7c3aed] hover:bg-[#6d28d9] text-[#ede0ff] text-[12px] font-semibold flex items-center gap-1.5 shadow-md"
          >
            <Plus className="w-4 h-4" />
            <span>Insert to Track A2</span>
          </button>
        </div>
      </div>
    </div>
  );
};
