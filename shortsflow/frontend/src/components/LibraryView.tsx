import React, { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Film,
  Flame,
  Pencil,
  RotateCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { mediaUrl } from '../api';
import type { JobRecord } from '../types';

type ProjectSort = 'newest' | 'clips' | 'duration';

interface LibraryViewProps {
  jobs: JobRecord[];
  onOpenJob: (jobId: string) => void;
  onRenameJob?: (jobId: string, title: string) => Promise<void> | void;
  onRetryJob?: (jobId: string) => Promise<void> | void;
  onDeleteJob?: (jobId: string) => Promise<void> | void;
  onNewJob: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  jobs,
  onOpenJob,
  onRenameJob,
  onRetryJob,
  onDeleteJob,
  onNewJob,
}) => {
  const [filter, setFilter] = useState<'ALL' | 'COMPLETED' | 'PROCESSING' | 'FAILED'>('ALL');
  const [sortBy, setSortBy] = useState<ProjectSort>('newest');
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [busyJobId, setBusyJobId] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const totalClips = jobs.reduce((acc, j) => acc + j.clips.length, 0);
    const approved = jobs.reduce((acc, j) => acc + j.clips.filter((c) => c.approved).length, 0);
    const cached = jobs.filter((j) => j.transcript_cached).length;
    return { totalJobs: jobs.length, totalClips, approved, cached };
  }, [jobs]);

  const filtered = useMemo(() => {
    const matches = jobs.filter((j) => {
      if (filter === 'COMPLETED' && j.status !== 'COMPLETED') return false;
      if (filter === 'FAILED' && j.status !== 'FAILED') return false;
      if (filter === 'PROCESSING' && (j.status === 'COMPLETED' || j.status === 'FAILED')) return false;
      if (query.trim() && !j.title.toLowerCase().includes(query.trim().toLowerCase())) return false;
      return true;
    });
    return [...matches].sort((a, b) => {
      if (sortBy === 'clips') return b.clips.length - a.clips.length;
      if (sortBy === 'duration') return (b.duration_sec || 0) - (a.duration_sec || 0);
      return Date.parse(b.created_at || '') - Date.parse(a.created_at || '');
    });
  }, [jobs, filter, query, sortBy]);

  const commitRename = async (jobId: string) => {
    const next = draftTitle.trim();
    if (!next || !onRenameJob) {
      setEditingId(null);
      return;
    }
    setBusyJobId(jobId);
    try {
      await onRenameJob(jobId, next);
      setEditingId(null);
    } finally {
      setBusyJobId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-headline text-2xl font-bold text-on-surface">Projects Library</h1>
          <p className="text-xs text-on-surface-variant">
            All processed videos, cached transcripts, and generated 9:16 Shorts.
          </p>
        </div>
        <button
          type="button"
          onClick={onNewJob}
          className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
        >
          <Sparkles className="h-3.5 w-3.5" /> New Clip Job
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-4">
          <div className="text-[11px] uppercase tracking-wider text-outline">Total Videos</div>
          <div className="mt-1 font-code text-2xl font-bold text-on-surface">{metrics.totalJobs}</div>
        </div>
        <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-4">
          <div className="text-[11px] uppercase tracking-wider text-outline">Generated Shorts</div>
          <div className="mt-1 font-code text-2xl font-bold text-primary">{metrics.totalClips}</div>
        </div>
        <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-4">
          <div className="text-[11px] uppercase tracking-wider text-outline">Approved</div>
          <div className="mt-1 font-code text-2xl font-bold text-tertiary">{metrics.approved}</div>
        </div>
        <div className="rounded-2xl bg-surface-container-low border border-outline-variant/25 p-4">
          <div className="text-[11px] uppercase tracking-wider text-outline">Cache Hits</div>
          <div className="mt-1 font-code text-2xl font-bold text-on-surface">{metrics.cached}</div>
        </div>
      </div>

      {/* Filter & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-xl bg-surface-container-low border border-outline-variant/25 p-1">
          {(['ALL', 'COMPLETED', 'PROCESSING', 'FAILED'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                filter === tab ? 'bg-primary-container text-white' : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as ProjectSort)}
            aria-label="Sort projects"
            className="rounded-xl border border-outline-variant/25 bg-surface-container-low px-3 py-2 text-xs text-on-surface focus:border-primary focus:outline-none"
          >
            <option value="newest">Sort: Newest</option>
            <option value="clips">Sort: Most Shorts</option>
            <option value="duration">Sort: Longest Video</option>
          </select>
          <div className="relative flex-1 sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-outline" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by title..."
              className="w-full rounded-xl border border-outline-variant/25 bg-surface-container-low py-2 pl-9 pr-3 text-xs text-on-surface placeholder:text-outline focus:border-primary focus:outline-none"
            />
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-12 text-center text-sm text-on-surface-variant">
          No matching video jobs found.
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((j) => {
            const isEditing = editingId === j.id;
            const isBusy = busyJobId === j.id;
            return (
              <div
                key={j.id}
                className="group flex flex-col overflow-hidden rounded-2xl border border-outline-variant/25 bg-surface-container-low text-left transition hover:border-primary/50"
              >
                <div className="relative h-40 w-full bg-surface-container-lowest">
                  <button
                    type="button"
                    onClick={() => onOpenJob(j.id)}
                    aria-label={`Open project ${j.title}`}
                    className="h-full w-full block cursor-pointer"
                  >
                    {j.clips[0]?.thumbnail_path ? (
                      <img
                        src={mediaUrl(j.clips[0].thumbnail_path)}
                        alt={j.title}
                        className="h-full w-full object-cover opacity-85 group-hover:opacity-100 transition"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center">
                        <Film className="h-8 w-8 text-outline-variant" />
                      </div>
                    )}
                  </button>
                  <span
                    className={`pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-code text-[10px] font-semibold backdrop-blur ${
                      j.status === 'COMPLETED'
                        ? 'bg-tertiary/20 text-tertiary border border-tertiary/30'
                        : j.status === 'FAILED'
                        ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                        : 'bg-primary-container/30 text-primary border border-primary/30'
                    }`}
                  >
                    {j.status === 'COMPLETED' && <CheckCircle2 className="h-3 w-3" />}
                    {j.status} · {j.progress_pct}%
                  </span>
                  {j.is_autopilot && (
                    <span className="pointer-events-none absolute left-3 bottom-3 rounded-full bg-black/75 px-2 py-0.5 font-code text-[10px] text-primary">
                      Autopilot
                    </span>
                  )}
                  <div className="absolute right-3 top-3 flex items-center gap-1.5">
                    {j.status === 'FAILED' && onRetryJob && (
                      <button
                        type="button"
                        disabled={isBusy}
                        title="Retry failed project"
                        aria-label={`Retry project ${j.title}`}
                        onClick={async (e) => {
                          e.stopPropagation();
                          setBusyJobId(j.id);
                          try {
                            await onRetryJob(j.id);
                          } finally {
                            setBusyJobId(null);
                          }
                        }}
                        className="rounded-full bg-black/75 p-1.5 text-amber-300 opacity-90 hover:opacity-100 hover:bg-amber-500/80 hover:text-black transition disabled:opacity-50 cursor-pointer"
                      >
                        <RotateCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                      </button>
                    )}
                    {onRenameJob && (
                      <button
                        type="button"
                        title="Rename project"
                        aria-label={`Rename project ${j.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingId(j.id);
                          setDraftTitle(j.title);
                        }}
                        className="rounded-full bg-black/75 p-1.5 text-on-surface-variant opacity-85 hover:opacity-100 hover:bg-primary-container hover:text-white transition cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {onDeleteJob && (
                      <button
                        type="button"
                        title="Delete project & source video"
                        aria-label={`Delete project ${j.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (window.confirm(`Delete project "${j.title}" and all its source & clip files?`)) {
                            void onDeleteJob(j.id);
                          }
                        }}
                        className="rounded-full bg-black/75 p-1.5 text-red-300 opacity-85 hover:opacity-100 hover:bg-red-600/80 hover:text-white transition cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-4 space-y-2.5 flex-1 flex flex-col justify-between w-full">
                  {isEditing ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitRename(j.id);
                          else if (e.key === 'Escape') setEditingId(null);
                        }}
                        autoFocus
                        maxLength={200}
                        aria-label="Project title"
                        className="flex-1 min-w-0 rounded-lg border border-primary/50 bg-surface-container-lowest px-2.5 py-1 text-xs text-on-surface focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isBusy || !draftTitle.trim()}
                        onClick={() => void commitRename(j.id)}
                        aria-label="Save project title"
                        className="rounded-lg bg-primary-container p-1.5 text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label="Cancel rename"
                        className="rounded-lg border border-outline-variant/30 p-1.5 text-on-surface-variant hover:text-on-surface cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenJob(j.id)}
                      className="text-left font-semibold text-sm text-on-surface line-clamp-2 hover:text-primary transition cursor-pointer"
                    >
                      {j.title}
                    </button>
                  )}

                  {j.status === 'FAILED' && j.error_message && (
                    <p className="text-[11px] text-red-300/90 line-clamp-1 font-code">
                      {j.error_message}
                    </p>
                  )}

                  <div className="flex items-center justify-between border-t border-outline-variant/20 pt-2.5 text-[11px] text-outline">
                    <span className="inline-flex items-center gap-1">
                      <Flame className="h-3.5 w-3.5 text-amber-400" />
                      {j.clips.length} Shorts
                    </span>
                    <span className="inline-flex items-center gap-1 font-code">
                      <Clock className="h-3 w-3" />
                      {j.duration_sec ? `${Math.round(j.duration_sec)}s` : '—'}
                    </span>
                    <span className="uppercase font-code text-primary">{j.caption_template}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
