import React, { useRef, useState } from 'react';
import { Layers, Upload, Plus, X, Film, Check } from 'lucide-react';
import { BrollItem } from '../../types/studio';
import { STUDIO_IMAGES } from '../../data/mockStudioData';
import { uploadBrollFile } from '../../api';

interface BrollModalProps {
  isOpen: boolean;
  initialTime: number;
  duration: number;
  onClose: () => void;
  onAddBroll: (item: Omit<BrollItem, 'id'>) => void;
}

const PRESET_BROLLS = [
  { label: 'Cloud Server Rack', url: STUDIO_IMAGES.brollServer, category: 'Tech' },
  { label: 'Podcast Microphone', url: STUDIO_IMAGES.mainSpeaker, category: 'Studio' },
  { label: 'Creative Studio Co-Host', url: STUDIO_IMAGES.coHostSpeaker, category: 'Aesthetic' },
];

export const BrollModal: React.FC<BrollModalProps> = ({
  isOpen,
  initialTime,
  duration,
  onClose,
  onAddBroll,
}) => {
  const [selectedUrl, setSelectedUrl] = useState<string>(PRESET_BROLLS[0].url);
  const [label, setLabel] = useState<string>(PRESET_BROLLS[0].label);
  const [startTime, setStartTime] = useState<number>(Math.max(0, Math.min(duration, initialTime)));
  const [brollDuration, setBrollDuration] = useState<number>(2.5);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    setUploadError(null);
    try {
      const res = await uploadBrollFile(file);
      setSelectedUrl(res.media_url);
      setLabel(file.name.replace(/\.[^/.]+$/, ''));
    } catch (err: any) {
      setUploadError(err.message || 'Failed to upload B-Roll file');
    } finally {
      setIsUploading(false);
    }
  };

  const handleConfirm = () => {
    onAddBroll({
      label: label.trim() || 'B-Roll Cutaway',
      start: +startTime.toFixed(2),
      duration: +brollDuration.toFixed(2),
      imageUrl: selectedUrl,
      icon: 'sparkles',
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-lg rounded-2xl bg-[#1c1b1d] ring-1 ring-[#4a4455]/60 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#4a4455]/30 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-[#4edea3]" />
            <h3 className="font-[var(--font-display)] text-[16px] font-semibold text-[#e5e1e4]">
              Add B-Roll Overlay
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
          {/* Upload or Choose */}
          <div className="flex items-center justify-between">
            <label className="text-[12px] font-medium text-[#ccc3d8]">Select Visual Asset</label>
            <input
              type="file"
              ref={fileInputRef}
              accept="video/*,image/*"
              className="hidden"
              onChange={handleFileUpload}
            />
            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="px-2.5 py-1 rounded bg-[#2a2a2c] hover:bg-[#353437] text-[#d2bbff] text-[11px] font-mono flex items-center gap-1.5 transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{isUploading ? 'Uploading...' : 'Upload Video/Image'}</span>
            </button>
          </div>

          {uploadError && (
            <div className="text-[11px] text-rose-400 bg-rose-500/10 p-2 rounded-lg">
              {uploadError}
            </div>
          )}

          {/* Preset list */}
          <div className="grid grid-cols-3 gap-2.5">
            {PRESET_BROLLS.map((item) => (
              <div
                key={item.label}
                onClick={() => {
                  setSelectedUrl(item.url);
                  setLabel(item.label);
                }}
                className={`relative rounded-xl overflow-hidden border cursor-pointer aspect-video group transition-all ${
                  selectedUrl === item.url
                    ? 'border-[#4edea3] ring-2 ring-[#4edea3]/40'
                    : 'border-[#4a4455]/30 hover:border-[#4a4455]'
                }`}
              >
                <img src={item.url} alt={item.label} className="w-full h-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent p-1.5 flex flex-col justify-end">
                  <span className="text-[10px] font-medium text-white truncate">{item.label}</span>
                </div>
                {selectedUrl === item.url && (
                  <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#4edea3] text-black flex items-center justify-center">
                    <Check className="w-3 h-3 stroke-[3]" />
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Label */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] text-[#958da1]">Track Label</label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="px-3 py-1.5 rounded-lg bg-[#201f22] text-[#e5e1e4] text-[12px] focus:outline-none focus:ring-1 focus:ring-[#4edea3]"
              placeholder="e.g. Cutaway reaction"
            />
          </div>

          {/* Start & Duration */}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] text-[#958da1]">Start Offset (seconds)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                max={duration}
                value={startTime}
                onChange={(e) => setStartTime(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#201f22] text-[#e5e1e4] text-[13px] font-mono focus:outline-none focus:ring-1 focus:ring-[#4edea3]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] text-[#958da1]">Duration (seconds)</label>
              <input
                type="number"
                step="0.1"
                min="0.5"
                max={Math.max(1, duration - startTime)}
                value={brollDuration}
                onChange={(e) => setBrollDuration(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#201f22] text-[#e5e1e4] text-[13px] font-mono focus:outline-none focus:ring-1 focus:ring-[#4edea3]"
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
            className="px-4 py-1.5 rounded-lg bg-[#007650] hover:bg-[#008f62] text-[#e5e1e4] text-[12px] font-semibold flex items-center gap-1.5 shadow-md"
          >
            <Plus className="w-4 h-4" />
            <span>Place on Track V2</span>
          </button>
        </div>
      </div>
    </div>
  );
};
