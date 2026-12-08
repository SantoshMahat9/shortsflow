import React, { useMemo, useState } from 'react';
import { CheckCircle2, Clock, Film, Flame, Search, Sparkles, Trash2 } from 'lucide-react';
import { mediaUrl } from '../api';
import type { JobRecord } from '../types';

interface LibraryViewProps {
  jobs: JobRecord[];
  onOpenJob: (jobId: string) => void;
  onDeleteJob?: (jobId: string) => Promise<void> | void;
  onNewJob: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({ jobs, onOpenJob, onDeleteJob, onNewJob }) => {
  const [filter, setFilter] = useState<'ALL' | 'COMPLETED' | 'PROCESSING' | 'FAILED'>('ALL');
  const [query, setQuery] = useState('');

  const metrics = useMemo(() => {
    const totalClips = jobs.reduce((acc, j) => acc + j.clips.length, 0);
    const approved = jobs.reduce((acc, j) => acc + j.clips.filter((c) => c.approved).length, 0);
    const cached = jobs.filter((j) => j.transcript_cached).length;
    return { totalJobs: jobs.length, totalClips, approved, cached };
  }, [jobs]);

  const filtered = useMemo(() => {
    return jobs.filter((j) => {
      if (filter === 'COMPLETED' && j.status !== 'COMPLETED') return false;
      if (filter === 'FAILED' && j.status !== 'FAILED') return false;
      if (filter === 'PROCESSING' && (j.status === 'COMPLETED' || j.status === 'FAILED')) return false;
      if (query.trim() && !j.title.toLowerCase().includes(query.trim().toLowerCase())) return false;
      return true;
    });
  }, [jobs, filter, query]);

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
        <div className="relative w-full sm:w-72">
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

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-12 text-center text-sm text-on-surface-variant">
          No matching video jobs found.
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((j) => (
            <button
              key={j.id}
              type="button"
              onClick={() => onOpenJob(j.id)}
              className="group flex flex-col overflow-hidden rounded-2xl border border-outline-variant/25 bg-surface-container-low text-left transition hover:border-primary/50 cursor-pointer"
            >
              <div className="relative h-40 w-full bg-surface-container-lowest">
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
                <span
                  className={`absolute left-3 top-3 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-code text-[10px] font-semibold backdrop-blur ${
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
                  <span className="absolute right-3 top-3 rounded-full bg-black/70 px-2 py-0.5 font-code text-[10px] text-primary">
                    Autopilot
                  </span>
                )}
                {onDeleteJob && (
                  <span
                    role="button"
                    tabIndex={0}
                    title="Delete project & source video"
                    aria-label={`Delete project ${j.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm(`Delete project "${j.title}" and all its source & clip files?`)) {
                        void onDeleteJob(j.id);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        if (window.confirm(`Delete project "${j.title}" and all its source & clip files?`)) {
                          void onDeleteJob(j.id);
                        }
                      }
                    }}
                    className={`absolute ${j.is_autopilot ? 'right-3 top-10' : 'right-3 top-3'} rounded-full bg-black/70 p-1.5 text-red-300 opacity-80 hover:opacity-100 hover:bg-red-600/80 hover:text-white transition`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </span>
                )}
              </div>

              <div className="p-4 space-y-2.5 flex-1 flex flex-col justify-between w-full">
                <h2 className="font-semibold text-sm text-on-surface line-clamp-2 group-hover:text-primary">
                  {j.title}
                </h2>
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
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
