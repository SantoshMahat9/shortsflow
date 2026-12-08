import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, Clock, Copy, Download, Flame, Loader2, RefreshCw, RotateCcw, Save, Search, Send, Sparkles, Trash2, X, Scissors, Wand2, AlertTriangle, CalendarPlus } from 'lucide-react';
import { DESCRIPTION_LIMIT, parseTags, SeoPanel, tagsCharCount, TITLE_IDEAL, TITLE_LIMIT } from './SeoPanel';
import {
  API_BASE,
  clipCustomMoment,
  deleteClip,
  getJob,
  mediaUrl,
  rerenderClip,
  retryJob,
  scheduleOrPublishClip,
  searchJobMoments,
  suggestClipSeo,
  updateClip,
} from '../api';
import type { ReframeLayout } from '../api';
import { toLocalInputValue } from '../utils/localTime';
import type { CaptionTemplateId, ClipRecord, JobRecord, MomentSearchHit, SubtitleMode } from '../types';

interface ResultsViewProps {
  jobId: string;
  onJobLoaded?: (job: JobRecord) => void;
  onOpenSchedule?: () => void;
  onOpenInspector?: (clip: ClipRecord, jobClips: ClipRecord[]) => void;
}

const STAGE_STEPS = [
  { key: 'INGEST', label: '16kHz Audio & Hash' },
  { key: 'TRANSCRIBE', label: 'Whisper + Cache' },
  { key: 'MOMENTS', label: 'Parallel Claude' },
  { key: 'RENDER', label: '320px Crop & FFmpeg' },
];

const TEMPLATE_PREVIEW_STYLES: Record<CaptionTemplateId, { badge: string; textClass: string }> = {
  hormozi: { badge: 'Hormozi', textClass: 'text-amber-300 font-black uppercase tracking-tight drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]' },
  karaoke: { badge: 'Karaoke', textClass: 'text-fuchsia-300 font-bold drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]' },
  beast: { badge: 'Beast', textClass: 'text-emerald-300 font-black uppercase drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)]' },
  box: { badge: 'Box', textClass: 'bg-primary-container/90 text-white px-2 py-0.5 rounded-md font-bold' },
  clean: { badge: 'Clean', textClass: 'text-white font-medium drop-shadow' },
};

export const ResultsView: React.FC<ResultsViewProps> = ({
  jobId,
  onJobLoaded,
  onOpenSchedule,
  onOpenInspector,
}) => {
  const [job, setJob] = useState<JobRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [streamKey, setStreamKey] = useState(0); // bump to reconnect live progress after a retry
  const [scheduleTarget, setScheduleTarget] = useState<ClipRecord | null>(null);
  const [scheduleTime, setScheduleTime] = useState(() => {
    return toLocalInputValue(new Date(Date.now() + 3600 * 1000));
  });
  const [scheduleMode, setScheduleMode] = useState<'schedule' | 'now'>('schedule');
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduleErr, setScheduleErr] = useState<string | null>(null);

  // Semantic Moment Search State (migrated from ClipForge)
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<MomentSearchHit[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [clippingHitIdx, setClippingHitIdx] = useState<number | null>(null);

  const handleSearchMoments = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await searchJobMoments(jobId, searchQuery.trim());
      setSearchHits(res.hits);
      if (res.hits.length === 0) {
        setSearchError('No matching moments found in this video transcript.');
      }
    } catch (err: unknown) {
      setSearchError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearching(false);
    }
  };

  const handleClipSearchHit = async (hit: MomentSearchHit, idx: number) => {
    setClippingHitIdx(idx);
    try {
      const newClip = await clipCustomMoment(jobId, {
        start_sec: hit.start_sec,
        end_sec: hit.end_sec,
        hook_title: hit.suggested_title,
        title: hit.suggested_title,
        caption_template: job?.caption_template || 'hormozi',
      });
      setJob((prev) => {
        if (!prev) return prev;
        const nextJob = { ...prev, clips: [newClip, ...prev.clips] };
        onJobLoaded?.(nextJob);
        return nextJob;
      });
      setSearchHits((prev) => prev.filter((_, i) => i !== idx));
    } catch (err: unknown) {
      setSearchError(err instanceof Error ? err.message : 'Failed to render moment clip');
    } finally {
      setClippingHitIdx(null);
    }
  };

  const load = async () => {
    try {
      const data = await getJob(jobId);
      setJob(data);
      setLoadError(null);
      onJobLoaded?.(data);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Could not load this project');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    setLoadError(null);
    setSearchHits([]);
    setSearchError(null);
    load();
  }, [jobId]);

  useEffect(() => {
    let pollTimer: number | undefined;
    let stopped = false;
    const es = new EventSource(`${API_BASE}/api/jobs/${jobId}/stream`, { withCredentials: true });

    // If the live stream drops (backend restart, proxy timeout), keep the page updating by polling.
    const startPolling = () => {
      if (pollTimer !== undefined || stopped) return;
      pollTimer = window.setInterval(async () => {
        try {
          const data = await getJob(jobId);
          setJob(data);
          if (data.status === 'COMPLETED' || data.status === 'FAILED') {
            window.clearInterval(pollTimer);
            onJobLoaded?.(data);
          }
        } catch {
          // backend unreachable; try again on the next tick
        }
      }, 2500);
    };

    es.addEventListener('clip_ready', (evt) => {
      try {
        const payload = JSON.parse((evt as MessageEvent).data) as { clip: ClipRecord };
        setJob((prev) => {
          if (!prev) return prev;
          const exists = prev.clips.some((c) => c.id === payload.clip.id);
          const nextClips = exists
            ? prev.clips.map((c) => (c.id === payload.clip.id ? payload.clip : c))
            : [...prev.clips, payload.clip].sort((a, b) => a.rank - b.rank);
          return { ...prev, clips: nextClips };
        });
      } catch {
        // ignore
      }
    });

    es.addEventListener('progress', (evt) => {
      try {
        const p = JSON.parse((evt as MessageEvent).data);
        setJob((prev) =>
          prev
            ? {
              ...prev,
              status: p.status,
              stage: p.stage,
              progress_pct: p.progress_pct,
              message: p.message,
              failed_stage: p.failed_stage,
              error_message: p.error_message,
              transcript_cached: p.transcript_cached ?? prev.transcript_cached,
            }
            : prev
        );
        if (p.status === 'COMPLETED' || p.status === 'FAILED') {
          stopped = true;
          load();
          es.close();
        }
      } catch {
        // ignore
      }
    });

    es.onerror = () => {
      es.close();
      startPolling();
    };
    return () => {
      stopped = true;
      es.close();
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
    };
  }, [jobId, streamKey]);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      const updated = await retryJob(jobId);
      setJob(updated);
      setStreamKey((k) => k + 1);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Retry failed');
    } finally {
      setRetrying(false);
    }
  };

  const handleConfirmSchedule = async () => {
    if (!scheduleTarget) return;
    setScheduleBusy(true);
    setScheduleErr(null);
    try {
      const iso = scheduleMode === 'schedule' ? new Date(scheduleTime).toISOString() : undefined;
      const updated = await scheduleOrPublishClip(scheduleTarget.id, scheduleMode, iso);
      setJob((prev) =>
        prev ? { ...prev, clips: prev.clips.map((c) => (c.id === updated.id ? updated : c)) } : prev
      );
      setScheduleTarget(null);
    } catch (err) {
      setScheduleErr(err instanceof Error ? err.message : 'Failed to schedule clip');
    } finally {
      setScheduleBusy(false);
    }
  };

  if (!loading && !job) {
    return (
      <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-8 text-center text-sm text-red-200 space-y-3">
        <p>{loadError || 'Could not load this project.'}</p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            load();
          }}
          className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
        >
          Try again
        </button>
      </div>
    );
  }

  if (loading || !job) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-2xl bg-surface-container-low animate-pulse" />
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-[460px] rounded-2xl bg-surface-container-low animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const activeStageIdx = STAGE_STEPS.findIndex((s) => s.key === job.status);
  const pendingSkeletonCount =
    job.status !== 'COMPLETED' && job.status !== 'FAILED'
      ? Math.max(0, job.num_clips - job.clips.filter((c) => c.status === 'READY' || c.status === 'APPROVED').length)
      : 0;

  return (
    <div className="space-y-6">
      {/* Live Stage Progress Banner */}
      <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-headline text-xl font-bold text-on-surface">{job.title}</h1>
            <p className="text-xs text-on-surface-variant mt-0.5">{job.message}</p>
          </div>
          <div className="flex items-center gap-2">
            {job.transcript_cached && (
              <span className="rounded-full bg-tertiary/15 border border-tertiary/30 px-2.5 py-0.5 font-code text-[10px] text-tertiary">
                Transcript Cached
              </span>
            )}
            <span
              className={`rounded-full px-3 py-1 font-code text-xs font-semibold ${job.status === 'COMPLETED'
                  ? 'bg-tertiary/15 text-tertiary'
                  : job.status === 'FAILED'
                    ? 'bg-red-500/20 text-red-300'
                    : 'bg-primary-container/25 text-primary'
                }`}
            >
              {job.status} · {job.progress_pct}%
            </span>
          </div>
        </div>

        <div className="h-1.5 w-full rounded-full bg-surface-container-highest overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${job.status === 'FAILED' ? 'bg-red-500' : 'bg-gradient-to-r from-primary-container to-tertiary'
              }`}
            style={{ width: `${job.progress_pct}%` }}
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {STAGE_STEPS.map((st, idx) => {
            const done = job.status === 'COMPLETED' || (activeStageIdx > idx && job.status !== 'FAILED');
            const current = job.status === st.key || (job.status === 'FAILED' && job.failed_stage === st.key);
            return (
              <div
                key={st.key}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${done
                    ? 'border-tertiary/30 bg-tertiary/10 text-tertiary'
                    : current && job.status === 'FAILED'
                      ? 'border-red-500/40 bg-red-500/10 text-red-300'
                      : current
                        ? 'border-primary/40 bg-primary-container/15 text-on-surface'
                        : 'border-outline-variant/20 bg-surface-container-lowest text-outline'
                  }`}
              >
                {done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : current && job.status !== 'FAILED' ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : current ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-outline-variant shrink-0" />
                )}
                <span className="truncate font-medium">{st.label}</span>
              </div>
            );
          })}
        </div>

        {loadError && <div className="text-xs text-red-300">{loadError}</div>}

        {job.status === 'FAILED' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/35 bg-red-500/10 p-3.5">
            <span className="text-xs text-red-200">
              <strong>Failed at {job.failed_stage}:</strong> {job.error_message}
            </span>
            <button
              type="button"
              onClick={handleRetry}
              disabled={retrying}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-500 cursor-pointer"
            >
              <RotateCcw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
              Retry Stage
            </button>
          </div>
        )}
      </div>

      {/* Natural-Language Moment Search Card (Migrated from ClipForge) */}
      <div className="rounded-2xl border border-outline-variant/20 bg-surface-container-low p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4 text-primary" />
            <span className="text-xs font-semibold text-on-surface">
              Natural-Language Moment Search (Transcript Semantic AI)
            </span>
          </div>
          <span className="text-[11px] text-on-surface-variant font-code">
            Auto-Snaps to Sentence Pauses
          </span>
        </div>

        <form onSubmit={handleSearchMoments} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder='e.g., "Find where they discuss pricing" or "Clip the funniest reaction"'
            className="flex-1 rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-4 py-2.5 text-xs text-on-surface placeholder:text-outline focus:border-primary focus:outline-none"
          />
          <button
            type="submit"
            disabled={searching || !searchQuery.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary-container px-4 py-2.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {searching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>Find & Clip Moment</span>
          </button>
        </form>

        {searchError && (
          <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5">
            {searchError}
          </div>
        )}

        {searchHits.length > 0 && (
          <div className="pt-2 space-y-2">
            <span className="text-[11px] font-semibold text-tertiary">
              Semantic Search Matches ({searchHits.length}):
            </span>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {searchHits.map((hit, idx) => (
                <div
                  key={`hit-${idx}`}
                  className="rounded-xl border border-outline-variant/25 bg-surface-container p-3 space-y-2 flex flex-col justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-code text-tertiary font-bold">
                        {hit.relevance_pct}% Match
                      </span>
                      <span className="inline-flex items-center gap-1 text-on-surface-variant font-code">
                        <Clock className="h-3 w-3" />
                        {Math.round(hit.start_sec)}s - {Math.round(hit.end_sec)}s ({Math.round(hit.duration)}s)
                      </span>
                    </div>
                    <p className="text-xs text-on-surface-variant line-clamp-3 italic">
                      "{hit.text}"
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={clippingHitIdx !== null}
                    onClick={() => handleClipSearchHit(hit, idx)}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-surface-container-high hover:bg-primary-container hover:text-white py-1.5 text-[11px] font-semibold text-on-surface transition cursor-pointer"
                  >
                    {clippingHitIdx === idx ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3 text-primary" />
                    )}
                    <span>Clip this Moment (9:16)</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Progressive 9:16 Results Grid */}
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {job.clips.map((clip) => (
          <ClipCard
            key={clip.id}
            clip={clip}
            jobSubtitleMode={job.subtitle_mode ?? 'generate'}
            jobLayout={job.reframe_mode ?? 'single'}
            onChanged={(updated) =>
              setJob((prev) => {
                if (!prev) return prev;
                const nextJob = { ...prev, clips: prev.clips.map((c) => (c.id === updated.id ? updated : c)) };
                onJobLoaded?.(nextJob);
                return nextJob;
              })
            }
            onDeleted={(id) =>
              setJob((prev) => {
                if (!prev) return prev;
                const nextJob = { ...prev, clips: prev.clips.filter((c) => c.id !== id) };
                onJobLoaded?.(nextJob);
                return nextJob;
              })
            }
            onOpenScheduleModal={(c) => {
              setScheduleErr(null);
              setScheduleTarget(c);
            }}
            onOpenInspector={onOpenInspector && ((c) => onOpenInspector(c, job.clips))}
          />
        ))}

        {Array.from({ length: pendingSkeletonCount }).map((_, idx) => (
          <div
            key={`skel-${idx}`}
            className="flex flex-col overflow-hidden rounded-2xl border border-outline-variant/20 bg-surface-container-low"
          >
            <div className="aspect-[9/16] max-h-[380px] bg-surface-container animate-pulse flex items-center justify-center">
              <div className="flex flex-col items-center gap-2 text-xs text-outline">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                <span>Rendering Short...</span>
              </div>
            </div>
            <div className="p-4 space-y-2.5">
              <div className="h-4 w-3/4 rounded bg-surface-container animate-pulse" />
              <div className="h-12 w-full rounded bg-surface-container animate-pulse" />
            </div>
          </div>
        ))}
      </div>

      {/* Schedule / Publish to YouTube Modal */}
      {scheduleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-outline-variant/30 bg-surface-container-low p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-headline text-base font-bold text-on-surface">
                Publish or Schedule Short
              </h3>
              <button
                type="button"
                onClick={() => setScheduleTarget(null)}
                className="text-outline hover:text-on-surface cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-on-surface-variant line-clamp-2">{scheduleTarget.title}</p>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScheduleMode('schedule')}
                className={`rounded-xl py-2 text-xs font-semibold cursor-pointer ${scheduleMode === 'schedule'
                    ? 'bg-primary-container text-white'
                    : 'bg-surface-container text-on-surface-variant'
                  }`}
              >
                Schedule Date/Time
              </button>
              <button
                type="button"
                onClick={() => setScheduleMode('now')}
                className={`rounded-xl py-2 text-xs font-semibold cursor-pointer ${scheduleMode === 'now'
                    ? 'bg-primary-container text-white'
                    : 'bg-surface-container text-on-surface-variant'
                  }`}
              >
                Publish Now
              </button>
            </div>

            {scheduleMode === 'schedule' && (
              <div className="space-y-1.5">
                <label className="text-xs text-on-surface-variant block">Publish At</label>
                <input
                  type="datetime-local"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                  className="w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 font-code text-xs text-on-surface"
                />
              </div>
            )}

            {scheduleErr && (
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300">
                {scheduleErr}
                {onOpenSchedule && (
                  <button
                    type="button"
                    onClick={() => {
                      setScheduleTarget(null);
                      onOpenSchedule();
                    }}
                    className="block mt-1 underline text-primary cursor-pointer"
                  >
                    Open YouTube Schedule settings
                  </button>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setScheduleTarget(null)}
                className="rounded-xl bg-surface-container px-4 py-2 text-xs text-on-surface-variant cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={scheduleBusy}
                onClick={handleConfirmSchedule}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
              >
                {scheduleBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                {scheduleMode === 'now' ? 'Upload to YouTube' : 'Confirm Schedule'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const ClipCard: React.FC<{
  clip: ClipRecord;
  onChanged: (c: ClipRecord) => void;
  onDeleted: (id: string) => void;
  onOpenScheduleModal: (c: ClipRecord) => void;
  onOpenInspector?: (c: ClipRecord) => void;
  jobSubtitleMode?: SubtitleMode;
  jobLayout?: ReframeLayout;
}> = ({ clip, onChanged, onDeleted, onOpenScheduleModal, onOpenInspector, jobSubtitleMode = 'generate', jobLayout = 'single' }) => {
  const [hookTitle, setHookTitle] = useState(clip.hook_title);
  const [title, setTitle] = useState(clip.title);
  const [description, setDescription] = useState(clip.description);
  const [hashtagsText, setHashtagsText] = useState((clip.hashtags || []).join(' '));
  const [tagsText, setTagsText] = useState((clip.tags || []).join(', '));
  const [seoOpen, setSeoOpen] = useState(false);
  const [template, setTemplate] = useState<CaptionTemplateId>(clip.caption_template);
  const [layout, setLayout] = useState<ReframeLayout>(jobLayout);
  const [captionMode, setCaptionMode] = useState<SubtitleMode>(jobSubtitleMode === 'original' ? 'original' : 'replace');
  const [busy, setBusy] = useState(false);
  const [seoQuickBusy, setSeoQuickBusy] = useState(false);
  const [renderVer, setRenderVer] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<'all' | 'title' | 'desc' | null>(null);

  useEffect(() => {
    setHookTitle(clip.hook_title);
    setTitle(clip.title);
    setDescription(clip.description);
    setHashtagsText((clip.hashtags || []).join(' '));
    setTagsText((clip.tags || []).join(', '));
  }, [clip.id, clip.hook_title, clip.title, clip.description, clip.hashtags, clip.tags]);

  // Every card action reports failures on the card instead of failing silently.
  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const isRendered = !!clip.video_path && (clip.status === 'READY' || clip.status === 'APPROVED');
  const downloadName = `${(title || 'shortsflow-clip').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60) || 'clip'}.mp4`;

  const copyText = async (text: string, which: 'all' | 'title' | 'desc') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(which);
      window.setTimeout(() => setCopiedField((prev) => (prev === which ? null : prev)), 1500);
    } catch {
      setActionError('Clipboard is not available in this browser');
    }
  };

  const handleCopyMeta = async () => {
    const text = [title, '', description, '', hashtagsText, '', tagsText ? `Tags: ${tagsText}` : ''].join('\n').trim();
    await copyText(text, 'all');
  };

  const handleQuickAiRewrite = async () => {
    setSeoQuickBusy(true);
    setActionError(null);
    try {
      const seo = await suggestClipSeo(clip.id);
      const nextTitle = seo.titles[0] || title;
      const nextDesc = seo.description || description;
      const nextHashtags = seo.hashtags || [];
      const nextTags = seo.tags || [];
      setTitle(nextTitle);
      setDescription(nextDesc);
      setHashtagsText(nextHashtags.join(' '));
      setTagsText(nextTags.join(', '));
      const updated = await updateClip(clip.id, {
        title: nextTitle,
        description: nextDesc,
        hashtags: nextHashtags,
        tags: nextTags,
      });
      onChanged({ ...updated, seo });
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Could not rewrite title & description');
    } finally {
      setSeoQuickBusy(false);
    }
  };

  const handleAppendCta = () => {
    if (description.includes('?')) return;
    const cta = 'What do you think? Drop your take in the comments 👇';
    setDescription(description.trim() ? `${description.trim()}\n\n${cta}` : cta);
  };

  const dirty =
    hookTitle !== clip.hook_title ||
    title !== clip.title ||
    description !== clip.description ||
    hashtagsText !== (clip.hashtags || []).join(' ') ||
    tagsText !== (clip.tags || []).join(', ') ||
    template !== clip.caption_template;

  const persistMeta = async () => {
    const tags = hashtagsText
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => (t.startsWith('#') ? t : `#${t}`));
    const updated = await updateClip(clip.id, {
      hook_title: hookTitle,
      title,
      description,
      hashtags: tags,
      tags: parseTags(tagsText),
      caption_template: template,
    });
    setTagsText((updated.tags || []).join(', '));
    onChanged(updated);
  };

  const saveMeta = () => runAction(persistMeta);

  const handleApprove = () =>
    runAction(async () => {
      onChanged(await updateClip(clip.id, { approved: !clip.approved }));
    });

  const handleRerender = () =>
    runAction(async () => {
      if (dirty) await persistMeta();
      const updated = await rerenderClip(clip.id, {
        caption_template: template,
        hook_title: hookTitle,
        include_hook_banner: false,
        reframe_mode: layout,
        subtitle_mode: captionMode,
      });
      setRenderVer((v) => v + 1);
      onChanged(updated);
    });

  const handleDelete = () => {
    if (!window.confirm(`Delete clip #${clip.rank} "${clip.title}"? The rendered video is removed too.`)) return;
    return runAction(async () => {
      await deleteClip(clip.id);
      onDeleted(clip.id);
    });
  };

  const previewStyle = TEMPLATE_PREVIEW_STYLES[template];

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-outline-variant/25 bg-surface-container-low shadow-xl">
      <div className="relative aspect-[9/16] max-h-[400px] w-full bg-black">
        {isRendered ? (
          <video
            key={`${clip.video_path}-${renderVer}`}
            src={`${mediaUrl(clip.video_path)}?v=${renderVer}`}
            poster={mediaUrl(clip.thumbnail_path)}
            controls
            playsInline
            className="h-full w-full object-contain"
          />
        ) : clip.status === 'FAILED' ? (
          <div className="flex h-full items-center justify-center p-4 text-center text-xs text-red-400">
            Render error: {clip.error_message}
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-outline animate-pulse">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
            Rendering clip #{clip.rank}...
          </div>
        )}

        <div className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-black/75 border border-tertiary/40 px-2.5 py-1 font-code text-xs font-bold text-tertiary backdrop-blur">
          <Flame className="h-3.5 w-3.5 text-amber-400" />
          {clip.virality_score > 0 ? `${clip.virality_score}/100` : 'Manual pick'}
        </div>
        <div className="absolute right-3 top-3 rounded-full bg-black/75 px-2.5 py-1 font-code text-[11px] text-on-surface backdrop-blur">
          #{clip.rank} · {Math.round(clip.end_sec - clip.start_sec)}s
        </div>

        {/* Live Template Swatch Preview when user switches preset before re-render */}
        {template !== clip.caption_template && (
          <div className="pointer-events-none absolute inset-x-4 bottom-12 text-center">
            <span className={`text-sm ${previewStyle.textClass}`}>
              Preview: {previewStyle.badge} Style
            </span>
          </div>
        )}
      </div>

      {clip.render_note && (
        <div className="border-b border-outline-variant/20 bg-surface-container px-4 py-1.5 text-[11px] text-on-surface-variant">
          {clip.render_note}
        </div>
      )}
      <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
        <div className="space-y-2.5">
          {/* 3s Hook Overlay */}
          <div className="flex items-center gap-1.5">
            <span className="font-code text-[10px] uppercase text-outline shrink-0">3s Hook:</span>
            <input
              type="text"
              value={hookTitle}
              onChange={(e) => setHookTitle(e.target.value)}
              placeholder="On-screen 3s hook..."
              className="w-full rounded-lg border border-outline-variant/25 bg-surface-container-lowest px-2 py-1 text-xs font-bold text-amber-300 focus:border-primary focus:outline-none"
            />
          </div>

          {/* Title + Live Mobile Cutoff Preview + 1-Click AI Rewrite */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="font-code text-[10px] uppercase tracking-wider text-on-surface-variant">
                Title
              </label>
              <div className="flex items-center gap-1.5">
                <span
                  className={`font-code text-[10px] ${
                    title.length > TITLE_LIMIT
                      ? 'text-red-300'
                      : title.length > TITLE_IDEAL
                        ? 'text-amber-300'
                        : 'text-tertiary'
                  }`}
                  title={`Under ${TITLE_IDEAL} chars fits cleanly on mobile feeds (YouTube max ${TITLE_LIMIT})`}
                >
                  {title.length}/{TITLE_IDEAL} mobile · {TITLE_LIMIT} max
                </span>
                <button
                  type="button"
                  onClick={() => copyText(title, 'title')}
                  title="Copy title"
                  className="rounded p-0.5 text-outline hover:text-on-surface cursor-pointer"
                >
                  {copiedField === 'title' ? <Check className="h-3 w-3 text-tertiary" /> : <Copy className="h-3 w-3" />}
                </button>
                <button
                  type="button"
                  onClick={handleQuickAiRewrite}
                  disabled={seoQuickBusy || busy}
                  title="Rewrite title, description, tags & hashtags automatically"
                  className="inline-flex items-center gap-1 rounded bg-primary-container/25 px-1.5 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary-container hover:text-white disabled:opacity-50 cursor-pointer"
                >
                  {seoQuickBusy ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Sparkles className="h-2.5 w-2.5" />}
                  AI Rewrite
                </button>
              </div>
            </div>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Write a scroll-stopping Shorts title..."
              className={`w-full rounded-lg border bg-surface-container-lowest px-2.5 py-1.5 text-sm font-semibold text-on-surface focus:outline-none ${
                title.length > TITLE_LIMIT
                  ? 'border-red-400/60 focus:border-red-400'
                  : 'border-outline-variant/25 focus:border-primary'
              }`}
            />
            {title.trim() && (
              <p className="truncate text-[10px] text-outline" title="Approximate mobile Shorts feed preview">
                Mobile preview:{' '}
                <span className="text-on-surface-variant">
                  {title.length > TITLE_IDEAL ? `${title.slice(0, TITLE_IDEAL - 1)}…` : title}
                  {!title.toLowerCase().includes('#shorts') && title.length + 8 <= TITLE_LIMIT ? ' #Shorts' : ''}
                </span>
              </p>
            )}
          </div>

          {/* Description + Counter + Quick CTA */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="font-code text-[10px] uppercase tracking-wider text-on-surface-variant">
                Description
              </label>
              <div className="flex items-center gap-1.5">
                <span
                  className={`font-code text-[10px] ${
                    description.length > DESCRIPTION_LIMIT ? 'text-red-300' : 'text-outline'
                  }`}
                >
                  {description.length}/{DESCRIPTION_LIMIT}
                </span>
                {!description.includes('?') && (
                  <button
                    type="button"
                    onClick={handleAppendCta}
                    title="Append a comment-engagement question"
                    className="rounded bg-surface-container px-1.5 py-0.5 text-[10px] font-medium text-on-surface-variant hover:text-on-surface cursor-pointer"
                  >
                    + CTA
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => copyText(description, 'desc')}
                  title="Copy description"
                  className="rounded p-0.5 text-outline hover:text-on-surface cursor-pointer"
                >
                  {copiedField === 'desc' ? <Check className="h-3 w-3 text-tertiary" /> : <Copy className="h-3 w-3" />}
                </button>
              </div>
            </div>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Hook sentence + context + question for comments..."
              className="w-full rounded-lg border border-outline-variant/25 bg-surface-container-lowest px-2.5 py-1.5 text-xs leading-relaxed text-on-surface-variant focus:border-primary focus:outline-none"
            />
          </div>

          {/* Hashtags */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="font-code text-[10px] uppercase tracking-wider text-on-surface-variant">
                Hashtags
              </label>
              <span className="font-code text-[10px] text-outline">Appended at end on upload</span>
            </div>
            <input
              type="text"
              value={hashtagsText}
              onChange={(e) => setHashtagsText(e.target.value)}
              placeholder="#Shorts #viral #topic"
              className="w-full rounded-lg border border-outline-variant/25 bg-surface-container-lowest px-2.5 py-1 font-code text-[11px] text-primary focus:border-primary focus:outline-none"
            />
          </div>

          {/* YouTube Search Tags */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="font-code text-[10px] uppercase tracking-wider text-on-surface-variant">
                YouTube Tags
              </label>
              <span
                className={`font-code text-[10px] ${
                  tagsCharCount(parseTags(tagsText)) > 500 ? 'text-red-300' : 'text-outline'
                }`}
              >
                {tagsCharCount(parseTags(tagsText))}/500
              </span>
            </div>
            <input
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="YouTube tags, separated by commas"
              aria-label="YouTube tags"
              className="w-full rounded-lg border border-outline-variant/25 bg-surface-container-lowest px-2.5 py-1 text-[11px] text-on-surface-variant focus:border-primary focus:outline-none"
            />
            {tagsCharCount(parseTags(tagsText)) > 500 && (
              <span className="text-[10px] text-red-300">
                Tags are over YouTube's 500-character limit; extra tags are dropped when saving.
              </span>
            )}
          </div>
          {seoOpen ? (
            <SeoPanel
              clipId={clip.id}
              saved={clip.seo}
              onUseTitle={setTitle}
              onUseDescription={setDescription}
              onUseTags={(t) => setTagsText(t.join(', '))}
              onUseHashtags={(h) => setHashtagsText(h.join(' '))}
              onApplyAndSave={async (seo) => {
                const nextTitle = seo.titles[0] || title;
                setTitle(nextTitle);
                setDescription(seo.description);
                setTagsText(seo.tags.join(', '));
                setHashtagsText(seo.hashtags.join(' '));
                await runAction(async () => {
                  const updated = await updateClip(clip.id, {
                    title: nextTitle,
                    description: seo.description,
                    tags: seo.tags,
                    hashtags: seo.hashtags,
                  });
                  onChanged({ ...updated, seo });
                });
              }}
              onClose={() => setSeoOpen(false)}
            />
          ) : (
            <button
              type="button"
              onClick={() => setSeoOpen(true)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-primary/35 bg-primary-container/15 py-1.5 text-xs font-semibold text-primary hover:bg-primary-container hover:text-white cursor-pointer"
            >
              <Wand2 className="h-3.5 w-3.5" />
              5 Title Options, Description &amp; Tags
            </button>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={template}
              onChange={(e) => setTemplate(e.target.value as CaptionTemplateId)}
              className="rounded-lg border border-outline-variant/25 bg-surface-container-lowest px-2.5 py-1 text-xs text-on-surface"
            >
              <option value="hormozi">Hormozi</option>
              <option value="karaoke">Karaoke</option>
              <option value="beast">Beast</option>
              <option value="box">Box</option>
              <option value="clean">Clean</option>
            </select>
            <select
              value={layout}
              onChange={(e) => setLayout(e.target.value as ReframeLayout)}
              title="Layout used on the next Re-render"
              className="rounded-lg border border-outline-variant/25 bg-surface-container-lowest px-2.5 py-1 text-xs text-on-surface"
            >
              <option value="single">Face tracking</option>
              <option value="gaming">Gaming (facecam)</option>
              <option value="split">Two speakers</option>
              <option value="fit">Fit + blur</option>
            </select>
            <select
              value={captionMode}
              onChange={(e) => setCaptionMode(e.target.value as SubtitleMode)}
              title="What to do with captions already burned into the source video (next Re-render)"
              className="rounded-lg border border-outline-variant/25 bg-surface-container-lowest px-2.5 py-1 text-xs text-on-surface"
            >
              <option value="replace">New captions</option>
              <option value="original">Keep original</option>
            </select>
            {dirty && (
              <button
                type="button"
                onClick={saveMeta}
                disabled={busy}
                className="inline-flex items-center gap-1 rounded-lg bg-surface-container-high px-2.5 py-1 text-xs font-medium text-on-surface hover:bg-surface-container-highest cursor-pointer"
              >
                <Save className="h-3 w-3" /> Save Edits
              </button>
            )}
          </div>
        </div>

        <div className="space-y-2 pt-2 border-t border-outline-variant/20">
          {actionError && (
            <div className="flex items-start gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="flex-1">{actionError}</span>
              <button type="button" onClick={() => setActionError(null)} className="cursor-pointer" aria-label="Dismiss">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {onOpenInspector && (
            <button
              type="button"
              disabled={busy || !isRendered}
              onClick={() => onOpenInspector(clip)}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary-container py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-40 cursor-pointer"
            >
              <Scissors className="h-3.5 w-3.5" />
              Edit clip
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <a
              href={isRendered ? `${mediaUrl(clip.video_path)}?v=${renderVer}&download=${encodeURIComponent(downloadName)}` : undefined}
              download={downloadName}
              aria-disabled={!isRendered}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold transition ${isRendered
                  ? 'bg-primary text-black hover:opacity-90 cursor-pointer'
                  : 'pointer-events-none bg-surface-container text-outline opacity-40'
                }`}
            >
              <Download className="h-3.5 w-3.5" />
              Download MP4
            </a>
            <button
              type="button"
              onClick={handleCopyMeta}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-surface-container py-2 text-xs font-medium text-on-surface hover:bg-surface-container-high cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5" />
              {copiedField === 'all' ? 'Copied!' : 'Copy title + tags'}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={handleApprove}
              disabled={busy}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${clip.approved
                  ? 'bg-tertiary text-black'
                  : 'bg-surface-container text-on-surface hover:bg-surface-container-high'
                }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {clip.approved ? 'Approved' : 'Approve'}
            </button>
            <button
              type="button"
              onClick={handleRerender}
              disabled={busy}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-surface-container py-2 text-xs font-medium text-on-surface hover:bg-surface-container-high cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
              Re-render
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={busy}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-red-500/15 py-2 text-xs font-medium text-red-300 hover:bg-red-500/25 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          </div>

          <button
            type="button"
            disabled={busy || (clip.status !== 'READY' && clip.status !== 'APPROVED')}
            onClick={() => onOpenScheduleModal(clip)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary-container/25 border border-primary/35 py-2 text-xs font-semibold text-primary hover:bg-primary-container hover:text-white transition disabled:opacity-40 cursor-pointer"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            {clip.publish_status === 'PUBLISHED'
              ? 'Published on YouTube'
              : clip.publish_status === 'SCHEDULED'
                ? `Scheduled: ${clip.scheduled_at ? new Date(clip.scheduled_at).toLocaleString() : ''}`
                : 'Schedule / Upload to YouTube'}
          </button>
          {clip.publish_error && <p className="text-[11px] text-amber-300">{clip.publish_error}</p>}
        </div>
      </div>
    </div>
  );
};
