import React, { useEffect, useState } from 'react';
import { AudioWaveform, Scissors, Check, X, RefreshCw, AlertCircle } from 'lucide-react';
import { detectSilence, SilenceInterval } from '../../api';
import { formatTimecode } from '../../utils/audioSynth';

interface SilenceModalProps {
  isOpen: boolean;
  clipId: string;
  duration: number;
  onClose: () => void;
  onApplyTrim: (intervals: SilenceInterval[]) => void;
}

export const SilenceModal: React.FC<SilenceModalProps> = ({
  isOpen,
  clipId,
  duration,
  onClose,
  onApplyTrim,
}) => {
  const [loading, setLoading] = useState(false);
  const [intervals, setIntervals] = useState<SilenceInterval[]>([]);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    runDetection();
  }, [isOpen, clipId]);

  const runDetection = async () => {
    setLoading(true);
    setError(null);
    try {
      const realClipId = clipId.startsWith('studio-') ? clipId.replace('studio-', '') : clipId;
      const res = await detectSilence(realClipId);
      setIntervals(res.silence_intervals);
      setSelectedIndices(res.silence_intervals.map((_, i) => i));
    } catch (err: unknown) {
      // Never invent intervals here: applying made-up cuts would remove real speech.
      setIntervals([]);
      setSelectedIndices([]);
      setError(err instanceof Error ? err.message : 'Silence detection failed');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  };

  const totalTimeSaved = selectedIndices.reduce(
    (acc, idx) => acc + (intervals[idx]?.duration || 0),
    0
  );

  const handleApply = () => {
    const chosen = selectedIndices.map((i) => intervals[i]);
    onApplyTrim(chosen);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-md rounded-2xl bg-[#1c1b1d] ring-1 ring-[#4a4455]/60 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#4a4455]/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AudioWaveform className="w-5 h-5 text-[#4edea3]" />
            <h3 className="font-[var(--font-display)] text-[16px] font-semibold text-[#e5e1e4]">
              Silence Detection & Auto-Trim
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
          <div className="text-[12px] text-[#ccc3d8]">
            FFmpeg scanned audio below -32dB threshold for pauses longer than 0.3s.
          </div>

          {loading ? (
            <div className="py-8 flex flex-col items-center justify-center gap-2 text-[#958da1]">
              <RefreshCw className="w-6 h-6 animate-spin text-[#4edea3]" />
              <span className="text-[12px]">Running audio waveform analysis...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-center text-red-300 text-[12px]">
              Could not analyse audio: {error}
            </div>
          ) : intervals.length === 0 ? (
            <div className="p-4 rounded-xl bg-[#201f22] text-center text-[#958da1] text-[12px]">
              No awkward pauses detected. Audio pacing is already optimal!
            </div>
          ) : (
            <div className="flex flex-col gap-2 max-h-56 overflow-y-auto pr-1">
              {intervals.map((inv, idx) => {
                const isSelected = selectedIndices.includes(idx);
                return (
                  <div
                    key={idx}
                    onClick={() => toggleIndex(idx)}
                    className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                      isSelected
                        ? 'border-[#4edea3]/50 bg-[#201f22]'
                        : 'border-[#4a4455]/20 bg-[#161517] opacity-60'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-4 h-4 rounded border flex items-center justify-center ${
                          isSelected
                            ? 'bg-[#4edea3] border-[#4edea3] text-black'
                            : 'border-[#958da1]'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </div>
                      <div>
                        <div className="font-mono text-[12px] text-[#e5e1e4]">
                          {formatTimecode(inv.start)} – {formatTimecode(inv.end)}
                        </div>
                        <div className="text-[11px] text-[#958da1]">Pause gap</div>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-[#4edea3] bg-[#007650]/20 px-2 py-0.5 rounded">
                      -{inv.duration.toFixed(2)}s
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {intervals.length > 0 && (
            <div className="p-3 rounded-xl bg-[#201f22] flex items-center justify-between font-mono text-[12px]">
              <span className="text-[#958da1]">Estimated Duration Saved:</span>
              <span className="text-[#4edea3] font-bold">-{totalTimeSaved.toFixed(2)}s</span>
            </div>
          )}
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
            disabled={selectedIndices.length === 0 || loading}
            onClick={handleApply}
            className="px-4 py-1.5 rounded-lg bg-[#4edea3] hover:bg-[#3ecb92] text-[#003824] text-[12px] font-bold flex items-center gap-1.5 shadow-md disabled:opacity-50"
          >
            <Scissors className="w-4 h-4" />
            <span>Apply Silence Trim</span>
          </button>
        </div>
      </div>
    </div>
  );
};
