"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
} from "lucide-react";
import {
  API_BASE,
  ClipItem,
  getProject,
  mediaUrl,
  ProgressEventPayload,
  ProjectItem,
  retryProject,
  searchProjectMoments,
  SemanticSearchHit,
} from "@/lib/api";

const PIPELINE_STEPS = [
  { key: "INGESTING", label: "Ingesting" },
  { key: "TRANSCRIBING", label: "Transcribe & Diarize" },
  { key: "FINDING_VIRAL", label: "Viral Finder" },
  { key: "REFRAMING", label: "Reframing 9:16" },
  { key: "CAPTIONING", label: "Captions & B-Roll" },
  { key: "RENDERING", label: "Rendering" },
];

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const projectId = params.id;

  const [project, setProject] = useState<ProjectItem | null>(null);
  const [liveProgress, setLiveProgress] = useState<ProgressEventPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchHits, setSearchHits] = useState<SemanticSearchHit[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const fetchProject = useCallback(async () => {
    try {
      const data = await getProject(projectId);
      setProject(data);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    fetchProject();
  }, [fetchProject]);

  useEffect(() => {
    if (!projectId) return;
    const es = new EventSource(`${API_BASE}/api/projects/${projectId}/stream`);
    es.addEventListener("progress", (evt) => {
      try {
        const payload: ProgressEventPayload = JSON.parse((evt as MessageEvent).data);
        setLiveProgress(payload);
        if (payload.status === "COMPLETED" || payload.status === "FAILED") {
          fetchProject();
          es.close();
        }
      } catch {
        // ignore malformed chunk
      }
    });
    es.onerror = () => {
      es.close();
    };
    return () => es.close();
  }, [projectId, fetchProject]);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      const updated = await retryProject(projectId);
      setProject(updated);
      setLiveProgress(null);
      window.location.reload();
    } finally {
      setRetrying(false);
    }
  };

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await searchProjectMoments(projectId, searchQuery.trim(), true);
      setSearchHits(res.hits);
      await fetchProject();
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setSearching(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-zinc-400">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-violet-400" />
        Loading ClipForge studio...
      </div>
    );
  }

  if (!project) {
    return <div className="text-center text-zinc-400">Project not found.</div>;
  }

  const currentStatus = liveProgress?.status ?? project.status;
  const progressPct = liveProgress?.progress_pct ?? project.progress_pct;
  const stageMessage = liveProgress?.stage_message ?? project.stage_message;
  const errorMessage = liveProgress?.error_message ?? project.error_message;
  const failedStage = liveProgress?.failed_stage ?? project.failed_stage;

  const activeIdx = PIPELINE_STEPS.findIndex((s) => s.key === currentStatus);

  return (
    <div className="space-y-6">
      {/* Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#222432] bg-[#111218] p-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-zinc-400">
            <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono uppercase text-zinc-300">
              {project.source_type}
            </span>
            {project.duration_sec ? (
              <span className="inline-flex items-center gap-1 font-mono">
                <Clock className="h-3.5 w-3.5 text-zinc-500" />
                {Math.round(project.duration_sec)}s
              </span>
            ) : null}
          </div>
          <h1 className="mt-1.5 text-xl font-bold text-white sm:text-2xl">{project.title}</h1>
        </div>
        <span
          className={`rounded-full px-3.5 py-1.5 font-mono text-xs font-semibold ${
            currentStatus === "COMPLETED"
              ? "border border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
              : currentStatus === "FAILED"
              ? "border border-red-500/30 bg-red-500/15 text-red-300"
              : "border border-violet-500/30 bg-violet-500/15 text-violet-300"
          }`}
        >
          {currentStatus} · {progressPct}%
        </span>
      </div>

      {/* Live SSE Pipeline Stepper */}
      <div className="rounded-2xl border border-[#222432] bg-[#111218] p-5 space-y-4">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-zinc-200">{stageMessage || "Processing..."}</span>
          <span className="font-mono text-violet-300">{progressPct}%</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
          <div
            className={`h-full transition-all duration-500 ${
              currentStatus === "FAILED"
                ? "bg-red-500"
                : "bg-gradient-to-r from-violet-500 to-emerald-400"
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="grid gap-2 pt-1 sm:grid-cols-6">
          {PIPELINE_STEPS.map((step, idx) => {
            const isDone =
              currentStatus === "COMPLETED" || (activeIdx > idx && currentStatus !== "FAILED");
            const isCurrent =
              step.key === currentStatus ||
              (currentStatus === "FAILED" && failedStage === step.key);
            return (
              <div
                key={step.key}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                  isDone
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : isCurrent && currentStatus === "FAILED"
                    ? "border-red-500/40 bg-red-500/10 text-red-300"
                    : isCurrent
                    ? "border-violet-500/40 bg-violet-500/15 text-white"
                    : "border-[#222432] bg-[#0c0d12] text-zinc-500"
                }`}
              >
                {isDone ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : isCurrent && currentStatus !== "FAILED" ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                ) : isCurrent ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-700" />
                )}
                <span className="truncate font-medium">{step.label}</span>
              </div>
            );
          })}
        </div>

        {currentStatus === "FAILED" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4">
            <div className="text-xs text-red-200">
              <strong className="font-semibold">Failed at {failedStage}:</strong> {errorMessage}
            </div>
            <button
              onClick={handleRetry}
              disabled={retrying}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-500"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${retrying ? "animate-spin" : ""}`} />
              Retry from Failed Stage
            </button>
          </div>
        )}
      </div>

      {/* Natural-Language Moment Search (pgvector) */}
      <div className="rounded-2xl border border-[#222432] bg-[#111218] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-semibold text-white">
              Natural-Language Moment Search
            </h2>
          </div>
          <span className="rounded bg-violet-500/15 px-2 py-0.5 font-mono text-[10px] text-violet-300">
            pgvector
          </span>
        </div>
        <form onSubmit={handleSemanticSearch} className="flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder='e.g. "Find where they discuss pricing" or "Clip the funniest reaction"'
            className="flex-1 rounded-xl border border-[#272938] bg-[#09090d] px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-violet-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={searching}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
          >
            {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Find &amp; Clip Moment
          </button>
        </form>
        {searchError && <p className="text-xs text-red-400">{searchError}</p>}
        {searchHits.length > 0 && (
          <div className="grid gap-3 md:grid-cols-3">
            {searchHits.map((hit, i) => (
              <div
                key={`${hit.start_sec}-${i}`}
                className="space-y-1.5 rounded-xl border border-violet-500/30 bg-[#0c0d12] p-3.5 text-xs"
              >
                <div className="flex items-center justify-between font-mono text-emerald-300 font-semibold">
                  <span>
                    {hit.start_sec.toFixed(1)}s – {hit.end_sec.toFixed(1)}s
                  </span>
                  <span>{Math.round(hit.score * 100)}% match</span>
                </div>
                <p className="line-clamp-3 text-zinc-300">{hit.text}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Ranked Viral Clips */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Flame className="h-4.5 w-4.5 text-amber-400" />
            Ranked Viral Shorts ({project.clips.length})
          </h2>
        </div>

        {project.clips.length === 0 ? (
          <div className="rounded-2xl border border-[#222432] bg-[#111218]/60 p-10 text-center text-sm text-zinc-400">
            {currentStatus === "COMPLETED"
              ? "No clips were generated for this video."
              : "Clips will appear here as soon as viral detection & rendering finish."}
          </div>
        ) : (
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {project.clips.map((clip: ClipItem) => (
              <div
                key={clip.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-[#222432] bg-[#111218] shadow-xl"
              >
                <div className="relative aspect-[9/16] max-h-[400px] w-full bg-[#09090d]">
                  {clip.video_path ? (
                    <video
                      src={mediaUrl(clip.video_path)}
                      poster={mediaUrl(clip.thumbnail_path)}
                      controls
                      playsInline
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                      Rendering 9:16 preview...
                    </div>
                  )}
                  <div className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-black/75 px-2.5 py-1 font-mono text-xs font-bold text-emerald-300 backdrop-blur">
                    <Flame className="h-3.5 w-3.5 text-amber-400" />
                    {clip.virality_score}/100
                  </div>
                  <div className="absolute right-3 top-3 rounded-full bg-black/75 px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-200 backdrop-blur">
                    #{clip.rank} · {Math.round(clip.end_sec - clip.start_sec)}s
                  </div>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-white line-clamp-2">{clip.hook_title}</h3>
                    <p className="text-xs text-zinc-400 line-clamp-2">{clip.reason}</p>
                    {clip.transcript_excerpt && (
                      <p className="rounded-xl border border-[#222432] bg-[#0c0d12] p-2.5 text-[11px] text-zinc-300 line-clamp-3">
                        &ldquo;{clip.transcript_excerpt}&rdquo;
                      </p>
                    )}
                  </div>

                  <div className="space-y-2.5 border-t border-[#222432] pt-3">
                    <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                      <div className="rounded-lg bg-[#0c0d12] px-2 py-1 text-center">
                        <span className="text-zinc-500">Hook </span>
                        <span className="text-violet-300 font-semibold">{clip.hook_score}</span>
                      </div>
                      <div className="rounded-lg bg-[#0c0d12] px-2 py-1 text-center">
                        <span className="text-zinc-500">Ret </span>
                        <span className="text-emerald-300 font-semibold">{clip.retention_score}</span>
                      </div>
                      <div className="rounded-lg bg-[#0c0d12] px-2 py-1 text-center text-zinc-400">
                        {clip.start_sec.toFixed(0)}s–{clip.end_sec.toFixed(0)}s
                      </div>
                    </div>

                    {clip.broll_keywords?.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {clip.broll_keywords.map((kw) => (
                          <span
                            key={kw}
                            className="inline-flex items-center gap-1 rounded-md border border-[#222432] bg-[#0c0d12] px-2 py-0.5 text-[10px] text-zinc-400"
                          >
                            <Tag className="h-2.5 w-2.5 text-violet-400" />
                            {kw}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
