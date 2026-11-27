"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Clock, Film, Flame, Plus, Search, Sparkles } from "lucide-react";
import { listProjects, mediaUrl, ProjectItem } from "@/lib/api";

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [filter, setFilter] = useState<"ALL" | "COMPLETED" | "PROCESSING" | "FAILED">("ALL");
  const [query, setQuery] = useState("");

  useEffect(() => {
    listProjects().then(setProjects);
  }, []);

  const stats = useMemo(() => {
    const totalClips = projects.reduce((acc, p) => acc + p.clips.length, 0);
    const completed = projects.filter((p) => p.status === "COMPLETED").length;
    const allScores = projects.flatMap((p) => p.clips.map((c) => c.virality_score));
    const avgScore =
      allScores.length > 0
        ? (allScores.reduce((a, b) => a + b, 0) / allScores.length).toFixed(1)
        : "—";
    return { totalProjects: projects.length, totalClips, completed, avgScore };
  }, [projects]);

  const filtered = useMemo(() => {
    return projects.filter((p) => {
      if (filter === "COMPLETED" && p.status !== "COMPLETED") return false;
      if (filter === "FAILED" && p.status !== "FAILED") return false;
      if (filter === "PROCESSING" && (p.status === "COMPLETED" || p.status === "FAILED")) return false;
      if (query.trim() && !p.title.toLowerCase().includes(query.trim().toLowerCase())) return false;
      return true;
    });
  }, [projects, filter, query]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Project Library</h1>
          <p className="text-xs text-zinc-400">
            Manage ingested long-form videos, track AI clipping pipelines, and inspect generated 9:16 shorts.
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-semibold text-white shadow shadow-violet-600/25 hover:bg-violet-500"
        >
          <Plus className="h-4 w-4" />
          New Clip Project
        </Link>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#222432] bg-[#111218] p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Total Projects</div>
          <div className="mt-1 text-2xl font-bold text-white font-mono">{stats.totalProjects}</div>
        </div>
        <div className="rounded-2xl border border-[#222432] bg-[#111218] p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Clips Generated</div>
          <div className="mt-1 text-2xl font-bold text-emerald-400 font-mono">{stats.totalClips}</div>
        </div>
        <div className="rounded-2xl border border-[#222432] bg-[#111218] p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Avg Virality Score</div>
          <div className="mt-1 text-2xl font-bold text-violet-400 font-mono">{stats.avgScore}</div>
        </div>
        <div className="rounded-2xl border border-[#222432] bg-[#111218] p-4">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">Completed Jobs</div>
          <div className="mt-1 text-2xl font-bold text-white font-mono">{stats.completed}</div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1.5 rounded-xl border border-[#222432] bg-[#111218] p-1">
          {(["ALL", "COMPLETED", "PROCESSING", "FAILED"] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setFilter(tab)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                filter === tab ? "bg-violet-600 text-white" : "text-zinc-400 hover:text-white"
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter projects by title..."
            className="w-full rounded-xl border border-[#222432] bg-[#111218] py-2 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-violet-500 focus:outline-none"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#222432] bg-[#111218]/60 p-12 text-center text-sm text-zinc-400">
          No matching projects found.
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((p) => (
            <Link
              key={p.id}
              href={`/projects/${p.id}`}
              className="group flex flex-col overflow-hidden rounded-2xl border border-[#222432] bg-[#111218] transition hover:border-violet-500/50"
            >
              <div className="relative h-40 w-full bg-[#09090d]">
                {p.clips[0]?.thumbnail_path ? (
                  <img
                    src={mediaUrl(p.clips[0].thumbnail_path)}
                    alt={p.title}
                    className="h-full w-full object-cover opacity-85 transition group-hover:opacity-100"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center bg-gradient-to-br from-violet-950/30 to-zinc-950">
                    <Film className="h-8 w-8 text-zinc-700" />
                  </div>
                )}
                <span
                  className={`absolute left-3 top-3 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold backdrop-blur ${
                    p.status === "COMPLETED"
                      ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                      : p.status === "FAILED"
                      ? "bg-red-500/20 text-red-300 border border-red-500/30"
                      : "bg-violet-500/20 text-violet-300 border border-violet-500/30"
                  }`}
                >
                  {p.status === "COMPLETED" && <CheckCircle2 className="h-3 w-3" />}
                  {p.status} · {p.progress_pct}%
                </span>
                <span className="absolute right-3 top-3 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[10px] text-zinc-300 uppercase">
                  {p.source_type}
                </span>
              </div>

              <div className="flex flex-1 flex-col justify-between p-4 space-y-3">
                <h2 className="font-semibold text-white line-clamp-2 group-hover:text-violet-300">
                  {p.title}
                </h2>
                <div className="flex items-center justify-between border-t border-[#222432] pt-3 text-xs text-zinc-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Flame className="h-3.5 w-3.5 text-amber-400" />
                    {p.clips.length} clips
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                    <Clock className="h-3 w-3" />
                    {p.duration_sec ? `${Math.round(p.duration_sec)}s` : "Pending"}
                  </span>
                  <span className="inline-flex items-center gap-1 text-violet-400 font-medium">
                    <Sparkles className="h-3 w-3" /> Open
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
