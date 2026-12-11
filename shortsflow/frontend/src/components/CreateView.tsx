import type { ReframeLayout } from '../api';
import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Eye,
  Film,
  FolderOpen,
  Link2,
  Loader2,
  Rocket,
  ShieldAlert,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { probeJobUrl } from '../api';
import type {
  CaptionTemplateId,
  ClipLengthPreset,
  JobRecord,
  PrivacyStatus,
  ProbeUrlResult,
  SubtitleMode,
} from '../types';

interface CreateViewProps {
  recentJobs: JobRecord[];
  initialUrl?: string;
  onSubmitUpload: (params: {
    file: File;
    numClips: number;
    clipLength: ClipLengthPreset;
    captionTemplate: CaptionTemplateId;
    language: string;
    subtitleMode: SubtitleMode;
    reframeMode: ReframeLayout;
    autoPublish?: boolean;
    privacyStatus?: PrivacyStatus;
    rightsConfirmed: boolean;
  }) => Promise<void>;
  onSubmitPathOrUrl: (params: {
    sourceType: 'local_path' | 'url';
    sourceInput: string;
    title?: string;
    rightsConfirmed: boolean;
    numClips: number;
    clipLength: ClipLengthPreset;
    captionTemplate: CaptionTemplateId;
    language: string;
    subtitleMode: SubtitleMode;
    reframeMode: ReframeLayout;
    autoPublish?: boolean;
    privacyStatus?: PrivacyStatus;
    sourceThumbnail?: string | null;
  }) => Promise<void>;
  onOpenJob: (jobId: string) => void;
}

const TEMPLATES: { id: CaptionTemplateId; label: string; preview: string }[] = [
  { id: 'hormozi', label: 'Hormozi', preview: 'YELLOW POP' },
  { id: 'karaoke', label: 'Karaoke', preview: 'Violet Sweep' },
  { id: 'beast', label: 'Beast', preview: 'GREEN BOLD' },
  { id: 'box', label: 'Box', preview: 'Pill Highlight' },
  { id: 'clean', label: 'Clean', preview: 'Minimal Sub' },
];

const LENGTHS: { id: ClipLengthPreset; label: string }[] = [
  { id: '15s', label: '15s' },
  { id: '30s', label: '30s' },
  { id: '45s', label: '45s' },
  { id: '60s', label: '60s' },
  { id: '<30s', label: '< 30s' },
  { id: '30-60s', label: '30–60s' },
  { id: '60-90s', label: '60–90s' },
  { id: 'auto', label: 'Auto' },
];

export const CreateView: React.FC<CreateViewProps> = ({
  recentJobs,
  initialUrl,
  onSubmitUpload,
  onSubmitPathOrUrl,
  onOpenJob,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [sourceMode, setSourceMode] = useState<'upload' | 'local_path' | 'url'>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPath, setLocalPath] = useState('');
  const [ownedUrl, setOwnedUrl] = useState('');
  const [urlPreview, setUrlPreview] = useState<ProbeUrlResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [rightsConfirmed, setRightsConfirmed] = useState(true);
  const [isDrag, setIsDrag] = useState(false);

  // Configuration
  const [numClips, setNumClips] = useState(5);
  const [clipLength, setClipLength] = useState<ClipLengthPreset>('30-60s');
  const [captionTemplate, setCaptionTemplate] = useState<CaptionTemplateId>('hormozi');
  const [language, setLanguage] = useState('en');
  const [subtitleMode, setSubtitleMode] = useState<SubtitleMode>('replace');
  const [reframeMode, setReframeMode] = useState<ReframeLayout>('single');
  const [autoPublish, setAutoPublish] = useState(false);
  const [privacyStatus, setPrivacyStatus] = useState<PrivacyStatus>('public');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleProbeUrl = async (targetUrl?: string) => {
    const clean = (targetUrl ?? ownedUrl).trim();
    if (!clean) return;
    setProbing(true);
    setError(null);
    try {
      const info = await probeJobUrl(clean);
      setUrlPreview(info);
    } catch (err) {
      setUrlPreview(null);
      setError(err instanceof Error ? err.message : 'Could not preview video URL');
    } finally {
      setProbing(false);
    }
  };

  useEffect(() => {
    if (initialUrl && initialUrl.trim()) {
      setSourceMode('url');
      setOwnedUrl(initialUrl.trim());
      setAutoPublish(true);
      void handleProbeUrl(initialUrl.trim());
    }
  }, [initialUrl]);

  const handleFile = (file: File | null) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['mp4', 'mov', 'webm'].includes(ext)) {
      setError('Unsupported format. Please choose an MP4, MOV, or WEBM file.');
      return;
    }
    setError(null);
    setSelectedFile(file);
    setSourceMode('upload');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!rightsConfirmed) {
      setError('Please confirm you only process your own or licensed content.');
      return;
    }

    setSubmitting(true);
    try {
      if (sourceMode === 'upload') {
        if (!selectedFile) throw new Error('Drop or select an MP4, MOV, or WEBM video first.');
        await onSubmitUpload({
          file: selectedFile,
          numClips,
          clipLength,
          captionTemplate,
          language,
          subtitleMode,
          reframeMode,
          autoPublish,
          privacyStatus,
          rightsConfirmed,
        });
      } else if (sourceMode === 'local_path') {
        if (!localPath.trim()) throw new Error('Enter a valid local video file path.');
        await onSubmitPathOrUrl({
          sourceType: 'local_path',
          sourceInput: localPath.trim(),
          rightsConfirmed,
          numClips,
          clipLength,
          captionTemplate,
          language,
          subtitleMode,
          reframeMode,
          autoPublish,
          privacyStatus,
        });
      } else {
        const cleanUrl = ownedUrl.trim();
        if (!cleanUrl) throw new Error('Enter an owned video URL.');
        if (!/^https?:\/\//i.test(cleanUrl)) {
          throw new Error('Enter a valid URL starting with http:// or https://');
        }
        await onSubmitPathOrUrl({
          sourceType: 'url',
          sourceInput: cleanUrl,
          title: urlPreview?.title,
          rightsConfirmed,
          numClips,
          clipLength,
          captionTemplate,
          language,
          subtitleMode,
          reframeMode,
          autoPublish,
          privacyStatus,
          sourceThumbnail: urlPreview?.thumbnail_url,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start ShortsFlow job');
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-headline text-2xl sm:text-3xl font-bold text-on-surface">
          Long Video to Ready YouTube Shorts
        </h1>
        <p className="text-sm text-on-surface-variant">
          16kHz audio extraction · Groq Whisper Turbo (cached by SHA-256) · parallel Claude moments · 320px/2s face-centered 9:16 crop.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-5 space-y-4">
          {/* Source Selector Tabs */}
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'upload' as const, label: 'Drag & Drop Video', icon: UploadCloud },
              { id: 'local_path' as const, label: 'Local File Path', icon: FolderOpen },
              { id: 'url' as const, label: 'Owned URL Import', icon: Link2 },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = sourceMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSourceMode(tab.id)}
                  className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-primary-container text-white shadow'
                      : 'bg-surface-container text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {sourceMode === 'upload' && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDrag(true);
              }}
              onDragLeave={() => setIsDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDrag(false);
                handleFile(e.dataTransfer.files?.[0] || null);
              }}
              onClick={() => fileRef.current?.click()}
              className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed py-10 px-6 text-center cursor-pointer transition ${
                isDrag
                  ? 'border-primary bg-primary-container/10'
                  : selectedFile
                  ? 'border-tertiary/60 bg-tertiary/5'
                  : 'border-outline-variant/40 bg-surface-container-lowest hover:border-primary/60'
              }`}
            >
              <input
                ref={fileRef}
                type="file"
                accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0] || null)}
              />
              <UploadCloud className="h-9 w-9 text-primary mb-2" />
              {selectedFile ? (
                <>
                  <p className="font-semibold text-sm text-on-surface">{selectedFile.name}</p>
                  <p className="text-xs text-tertiary mt-1">
                    {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB · Click to change file
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold text-sm text-on-surface">
                    Drag &amp; drop MP4, MOV, or WEBM here, or browse
                  </p>
                  <p className="text-xs text-outline mt-1">
                    Processed locally or via fast cloud Whisper · Re-runs hit SHA-256 transcript cache
                  </p>
                </>
              )}
            </div>
          )}

          {sourceMode === 'local_path' && (
            <div className="space-y-2">
              <label className="text-xs text-on-surface-variant font-medium block">
                Absolute Path on Machine / Container
              </label>
              <input
                type="text"
                value={localPath}
                onChange={(e) => setLocalPath(e.target.value)}
                placeholder="e.g. D:\Videos\podcast_ep12.mp4 or /storage/watch/video.mp4"
                className="w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-4 py-3 font-code text-xs text-on-surface placeholder:text-outline focus:border-primary focus:outline-none"
              />
            </div>
          )}

          {sourceMode === 'url' && (
            <div className="space-y-3">
              <label className="text-xs text-on-surface-variant font-medium block">
                Owned / Authorized Video URL
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={ownedUrl}
                  onChange={(e) => {
                    setOwnedUrl(e.target.value);
                    setUrlPreview(null);
                  }}
                  placeholder="https://youtube.com/watch?v=... or direct MP4 link (owned / licensed content)"
                  className="flex-1 rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-4 py-3 text-sm text-on-surface placeholder:text-outline focus:border-primary focus:outline-none"
                />
                <button
                  type="button"
                  disabled={probing || !ownedUrl.trim()}
                  onClick={() => void handleProbeUrl()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-outline-variant/35 bg-surface-container px-4 py-3 text-xs font-semibold text-on-surface hover:bg-surface-container-high disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {probing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5 text-primary" />}
                  Preview URL
                </button>
              </div>
              {urlPreview && (
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 rounded-xl border border-primary/35 bg-surface-container p-3">
                  {urlPreview.thumbnail_url ? (
                    <img
                      src={urlPreview.thumbnail_url}
                      alt={urlPreview.title}
                      className="h-20 w-36 rounded-lg object-cover shrink-0 bg-black"
                    />
                  ) : (
                    <div className="h-20 w-36 rounded-lg bg-surface-container-lowest flex items-center justify-center shrink-0">
                      <Film className="h-6 w-6 text-outline" />
                    </div>
                  )}
                  <div className="min-w-0 space-y-1">
                    <div className="font-semibold text-sm text-on-surface line-clamp-2">{urlPreview.title}</div>
                    <div className="flex flex-wrap items-center gap-2 font-code text-[11px] text-outline">
                      {urlPreview.uploader && <span>{urlPreview.uploader}</span>}
                      {urlPreview.duration_sec && (
                        <span>
                          {Math.floor(urlPreview.duration_sec / 60)}m {Math.round(urlPreview.duration_sec % 60)}s
                        </span>
                      )}
                      {urlPreview.extractor && (
                        <span className="rounded bg-primary-container/20 px-1.5 py-0.5 text-primary uppercase text-[10px]">
                          {urlPreview.extractor}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Visible Rights Notice */}
          <label className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/5 px-3.5 py-2.5 text-xs text-amber-200/90 cursor-pointer">
            <input
              type="checkbox"
              checked={rightsConfirmed}
              onChange={(e) => setRightsConfirmed(e.target.checked)}
              className="mt-0.5 accent-primary-container"
            />
            <span>
              <strong className="inline-flex items-center gap-1 text-amber-300">
                <ShieldAlert className="h-3.5 w-3.5" /> Own / Licensed Content Notice:
              </strong>{' '}
              Only process your own or properly licensed content. ShortsFlow is built for creator automation on owned media.
            </span>
          </label>
        </div>

        {/* Simple 4-Field Configuration Row */}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-4 space-y-2">
            <div className="flex justify-between text-xs font-semibold text-on-surface-variant">
              <span>Number of Clips</span>
              <span className="font-code text-tertiary">{numClips} Shorts</span>
            </div>
            <input
              type="range"
              min={1}
              max={10}
              value={numClips}
              onChange={(e) => setNumClips(Number(e.target.value))}
              className="w-full accent-primary-container"
            />
            <div className="flex justify-between font-code text-[10px] text-outline">
              <span>1</span>
              <span>3–10 recommended</span>
              <span>10</span>
            </div>
          </div>

          <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-4 space-y-2">
            <span className="text-xs font-semibold text-on-surface-variant block">Clip Length</span>
            <div className="grid grid-cols-4 gap-1.5">
              {LENGTHS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setClipLength(l.id)}
                  className={`rounded-lg py-1.5 text-[11px] font-medium transition cursor-pointer ${
                    clipLength === l.id
                      ? 'bg-primary-container text-white'
                      : 'bg-surface-container text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-4 space-y-2">
            <span className="text-xs font-semibold text-on-surface-variant block">Caption Template</span>
            <select
              value={captionTemplate}
              onChange={(e) => setCaptionTemplate(e.target.value as CaptionTemplateId)}
              className="w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 text-xs text-on-surface"
            >
              {TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label} — {t.preview}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-4 space-y-2">
            <span className="text-xs font-semibold text-on-surface-variant block">Language</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 text-xs text-on-surface"
            >
              <option value="en">English (en)</option>
              <option value="auto">Auto Detect</option>
              <option value="es">Spanish (es)</option>
              <option value="fr">French (fr)</option>
              <option value="de">German (de)</option>
              <option value="hi">Hindi (hi)</option>
            </select>
          </div>

          <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-4 space-y-2">
            <span className="text-xs font-semibold text-on-surface-variant block">Layout</span>
            <select
              value={reframeMode}
              onChange={(e) => setReframeMode(e.target.value as ReframeLayout)}
              className="w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 text-xs text-on-surface"
            >
              <option value="single">Face tracking (talking, podcasts)</option>
              <option value="gaming">Gaming: facecam on top, gameplay below</option>
              <option value="split">Two speakers stacked</option>
              <option value="fit">Fit whole frame + blurred fill</option>
            </select>
            {reframeMode === 'gaming' && (
              <p className="text-[11px] text-outline">
                Finds the streamer facecam in each clip; clips without one use the full gameplay frame.
              </p>
            )}
          </div>

          <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-4 space-y-2">
            <span className="text-xs font-semibold text-on-surface-variant block">Captions</span>
            <select
              value={subtitleMode}
              onChange={(e) => setSubtitleMode(e.target.value as SubtitleMode)}
              className="w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 text-xs text-on-surface"
            >
              <option value="replace">New captions (hide any already in the video)</option>
              <option value="original">Keep the video's own captions, add none</option>
            </select>
            {subtitleMode === 'replace' && (
              <p className="text-[11px] text-outline">
                If the video already has captions, ShortsFlow blurs them first, so you never see two sets.
              </p>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-4 flex flex-wrap items-center justify-between gap-4">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoPublish}
              onChange={(e) => setAutoPublish(e.target.checked)}
              className="mt-0.5 accent-primary-container"
            />
            <div>
              <div className="text-xs font-semibold text-on-surface flex items-center gap-1.5">
                <Rocket className="h-3.5 w-3.5 text-primary" />
                Full Automation: Auto-Schedule &amp; Upload to YouTube
              </div>
              <p className="text-[11px] text-outline">
                Automatically queue generated Shorts into your daily time slots and upload via YouTube Data API v3.
              </p>
            </div>
          </label>
          {autoPublish && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-outline">Privacy</span>
              <select
                value={privacyStatus}
                onChange={(e) => setPrivacyStatus(e.target.value as PrivacyStatus)}
                aria-label="YouTube upload privacy"
                className="rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-1.5 text-xs text-on-surface"
              >
                <option value="public">Public (on publishAt)</option>
                <option value="unlisted">Unlisted</option>
                <option value="private">Private</option>
              </select>
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-300">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-primary-container px-7 py-3.5 text-sm font-semibold text-white shadow-lg shadow-primary-container/30 hover:brightness-110 disabled:opacity-50 cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Starting Automation Pipeline...
            </>
          ) : autoPublish ? (
            <>
              <Rocket className="h-4 w-4" />
              Start Full Automation ({numClips} Shorts)
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              Generate {numClips} Shorts Now
            </>
          )}
        </button>
      </form>

      {/* Recent Jobs */}
      {recentJobs.length > 0 && (
        <div className="space-y-3 pt-2">
          <h2 className="font-headline text-sm font-semibold text-on-surface">Recent Video Jobs</h2>
          <div className="grid gap-3 md:grid-cols-3">
            {recentJobs.slice(0, 6).map((j) => (
              <button
                key={j.id}
                type="button"
                onClick={() => onOpenJob(j.id)}
                className="flex flex-col justify-between rounded-xl border border-outline-variant/20 bg-surface-container-low p-4 text-left hover:border-primary/50 transition cursor-pointer"
              >
                <div className="flex items-center justify-between text-[11px] font-code">
                  <span className={j.status === 'COMPLETED' ? 'text-tertiary' : j.status === 'FAILED' ? 'text-red-400' : 'text-primary'}>
                    {j.status} · {j.progress_pct}%
                  </span>
                  <span className="text-outline uppercase">{j.caption_template}</span>
                </div>
                <div className="mt-2 font-semibold text-sm text-on-surface truncate">{j.title}</div>
                <div className="mt-2 flex items-center justify-between text-[11px] text-outline">
                  <span className="inline-flex items-center gap-1">
                    <Film className="h-3 w-3" /> {j.clips.length} clips
                  </span>
                  <span className="inline-flex items-center gap-1 font-code">
                    <Clock className="h-3 w-3" /> {j.duration_sec ? `${Math.round(j.duration_sec)}s` : '—'}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
