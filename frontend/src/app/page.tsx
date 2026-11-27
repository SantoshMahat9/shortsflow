"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Film,
  Flame,
  Gamepad2,
  Languages,
  Link2,
  Loader2,
  Scissors,
  ShieldCheck,
  Sparkles,
  Trophy,
  UploadCloud,
  User,
  Users,
  Wand2,
} from "lucide-react";
import {
  BrandKitSummary,
  CaptionTemplate,
  ClipLengthPref,
  createYouTubeProject,
  listBrandKits,
  listProjects,
  mediaUrl,
  ProjectConfig,
  ProjectItem,
  ReframeMode,
  uploadVideoInChunks,
} from "@/lib/api";

const CAPTION_TEMPLATES: {
  id: CaptionTemplate;
  label: string;
  sample: string;
  highlightClass: string;
}[] = [
  { id: "hormozi", label: "Hormozi", sample: "BIGGEST SECRET", highlightClass: "text-amber-300 font-black italic" },
  { id: "beast", label: "Beast", sample: "INSANE HOOK", highlightClass: "text-emerald-400 font-black uppercase" },
  { id: "karaoke", label: "Karaoke", sample: "Word Sweep", highlightClass: "text-violet-300 font-bold" },
  { id: "box", label: "Box", sample: "Pill Highlight", highlightClass: "bg-violet-600 text-white px-1.5 py-0.5 rounded font-bold" },
  { id: "simple", label: "Simple", sample: "Clean Sub", highlightClass: "text-zinc-200 font-medium" },
];

const REFRAME_MODES: { id: ReframeMode; label: string; icon: typeof Sparkles }[] = [
  { id: "auto", label: "Auto Detect", icon: Wand2 },
  { id: "single_speaker", label: "Speaker", icon: User },
  { id: "two_speaker_split", label: "2-Speaker Split", icon: Users },
  { id: "game", label: "Game Mode", icon: Gamepad2 },
  { id: "sports", label: "Sports Track", icon: Trophy },
];

const CLIP_LENGTHS: { id: ClipLengthPref; label: string }[] = [
  { id: "<30s", label: "<30s" },
  { id: "30-60s", label: "30–60s" },
  { id: "60-90s", label: "60–90s" },
  { id: "auto", label: "Auto" },
];

export default function CreateDashboardPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [title, setTitle] = useState("");

  const [config, setConfig] = useState<ProjectConfig>({
    trim_start_sec: 0,
    trim_end_sec: null,
    clip_length: "30-60s",
    num_clips: 5,
    reframe_mode: "auto",
    caption_language: "en",
    auto_translate: false,
    caption_template: "hormozi",
    brand_kit_id: null,
    resolution: "1080p",
  });

  const [brandKits, setBrandKits] = useState<BrandKitSummary[]>([]);
  const [recentProjects, setRecentProjects] = useState<ProjectItem[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listBrandKits().then(setBrandKits);
    listProjects().then((items) => setRecentProjects(items.slice(0, 3)));
  }, []);

  const handleFilePick = (file: File | null) => {
    if (!file) return;
    const ext = file.name.split(".").pop()?.toLowerCase() || "";
    if (!["mp4", "mov", "webm"].includes(ext)) {
      setError("Unsupported format. Please upload MP4, MOV, or WEBM.");
      return;
    }
    setError(null);
    setSelectedFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    setUploadPct(0);

    try {
      if (youtubeUrl.trim() && !selectedFile) {
        if (!rightsConfirmed) {
          throw new Error("Please confirm you own or have permission to repurpose this YouTube video.");
        }
        const project = await createYouTubeProject(
          youtubeUrl.trim(),
          rightsConfirmed,
          config,
          title.trim() || undefined
        );
        router.push(`/projects/${project.id}`);
        return;
      }

      if (selectedFile) {
        const project = await uploadVideoInChunks(
          selectedFile,
          config,
          (pct) => setUploadPct(pct),
          title.trim() || undefined
        );
        router.push(`/projects/${project.id}`);
        return;
      }

      throw new Error("Paste a YouTube URL or drop a video file to generate clips.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to launch clipping pipeline");
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Hero Ingestion Card (YouTube Bar + Dropzone) */}
      <form onSubmit={handleSubmit} className="space-y-5">
        <div className="rounded-2xl border border-[#222432] bg-[#111218]/90 p-5 shadow-2xl shadow-black/40 space-y-4">
          {/* Top YouTube URL + Primary CTA Bar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="url"
                value={youtubeUrl}
                onChange={(e) => {
                  setYoutubeUrl(e.target.value);
                  if (e.target.value && selectedFile) setSelectedFile(null);
                }}
                placeholder="https://youtube.com/watch?v=...  (Paste YouTube link to analyze heatmap & speech)"
                className="w-full rounded-xl border border-[#272938] bg-[#09090d] py-3 pl-10 pr-4 text-sm text-white placeholder-zinc-500 focus:border-violet-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-violet-600/30 transition hover:brightness-110 disabled:opacity-50"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Launching...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Generate Viral Clips
                </>
              )}
            </button>
          </div>

          {/* Rights & Optional Title row */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-zinc-400">
              <input
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(e) => setRightsConfirmed(e.target.checked)}
                className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 accent-violet-500"
              />
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-amber-400" />
                I own or have authorization to repurpose this YouTube video.
              </span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Optional project title..."
              className="w-full rounded-lg border border-[#222432] bg-[#09090d] px-3 py-1.5 text-xs text-white placeholder-zinc-600 focus:border-violet-500 focus:outline-none sm:w-64"
            />
          </div>

          {/* Drag-and-Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFilePick(e.dataTransfer.files?.[0] || null);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-9 text-center transition ${
              isDragging
                ? "border-violet-500 bg-violet-500/10"
                : selectedFile
                ? "border-emerald-500/50 bg-emerald-500/5"
                : "border-[#2a2d3d] bg-[#0c0d12] hover:border-violet-500/50 hover:bg-[#13141c]"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
              className="hidden"
              onChange={(e) => handleFilePick(e.target.files?.[0] || null)}
            />
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-[#2a2d3d] bg-[#161821]">
              {selectedFile ? (
                <Film className="h-5 w-5 text-emerald-400" />
              ) : (
                <UploadCloud className="h-5 w-5 text-violet-400" />
              )}
            </div>
            {selectedFile ? (
              <div className="space-y-1">
                <p className="text-sm font-semibold text-white">{selectedFile.name}</p>
                <p className="text-xs text-emerald-300">
                  {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB · Ready for chunked upload (click to swap)
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="text-sm font-semibold text-zinc-200">
                  Drop a video here or <span className="text-violet-400">browse files</span>
                </p>
                <p className="text-xs text-zinc-500">
                  Supports MP4, MOV, WEBM · Chunked upload · No arbitrary duration cap
                </p>
              </div>
            )}
          </div>

          {submitting && selectedFile && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-zinc-400">
                <span>Uploading chunks to ClipForge storage...</span>
                <span className="font-mono text-violet-300">{uploadPct}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full bg-gradient-to-r from-violet-500 to-emerald-400 transition-all"
                  style={{ width: `${uploadPct}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
              {error}
            </div>
          )}
        </div>

        {/* 4-Column Configuration Cards */}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {/* Card 1: Reframing Mode */}
          <div className="rounded-2xl border border-[#222432] bg-[#111218] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Reframing Mode
              </span>
              <span className="rounded bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] text-violet-300">
                9:16
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {REFRAME_MODES.map((m) => {
                const Icon = m.icon;
                const active = config.reframe_mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setConfig({ ...config, reframe_mode: m.id })}
                    className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-medium transition ${
                      active
                        ? "border-violet-500 bg-violet-500/15 text-white"
                        : "border-[#222432] bg-[#0c0d12] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                    } ${m.id === "auto" ? "col-span-2" : ""}`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${active ? "text-violet-400" : "text-zinc-500"}`} />
                    <span className="truncate">{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Card 2: Clip Length, Count & Trim */}
          <div className="rounded-2xl border border-[#222432] bg-[#111218] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Clip Length &amp; Trim
              </span>
              <span className="font-mono text-xs text-emerald-400">{config.num_clips} clips</span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {CLIP_LENGTHS.map((len) => {
                const active = config.clip_length === len.id;
                return (
                  <button
                    key={len.id}
                    type="button"
                    onClick={() => setConfig({ ...config, clip_length: len.id })}
                    className={`rounded-lg border py-1.5 text-[11px] font-medium transition ${
                      active
                        ? "border-violet-500 bg-violet-500/20 text-white"
                        : "border-[#222432] bg-[#0c0d12] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {len.label}
                  </button>
                );
              })}
            </div>
            <div>
              <div className="mb-1 flex justify-between text-[11px] text-zinc-500">
                <span>Max Clips</span>
                <span className="font-mono text-zinc-300">1 – 15</span>
              </div>
              <input
                type="range"
                min={1}
                max={15}
                value={config.num_clips}
                onChange={(e) => setConfig({ ...config, num_clips: Number(e.target.value) })}
                className="w-full accent-violet-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="relative">
                <Scissors className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-500" />
                <input
                  type="number"
                  min={0}
                  value={config.trim_start_sec}
                  onChange={(e) =>
                    setConfig({ ...config, trim_start_sec: Math.max(0, Number(e.target.value) || 0) })
                  }
                  placeholder="Start (s)"
                  className="w-full rounded-lg border border-[#222432] bg-[#0c0d12] py-1.5 pl-7 pr-2 font-mono text-xs text-white"
                />
              </div>
              <input
                type="number"
                min={1}
                value={config.trim_end_sec ?? ""}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    trim_end_sec: e.target.value ? Number(e.target.value) : null,
                  })
                }
                placeholder="End (s)"
                className="w-full rounded-lg border border-[#222432] bg-[#0c0d12] px-2.5 py-1.5 font-mono text-xs text-white placeholder-zinc-600"
              />
            </div>
          </div>

          {/* Card 3: Caption Style */}
          <div className="rounded-2xl border border-[#222432] bg-[#111218] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Caption Style
              </span>
              <span className="text-[11px] text-zinc-500">5 Templates</span>
            </div>
            <div className="space-y-1.5">
              {CAPTION_TEMPLATES.map((tpl) => {
                const active = config.caption_template === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setConfig({ ...config, caption_template: tpl.id })}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-1.5 text-xs transition ${
                      active
                        ? "border-violet-500 bg-violet-500/15 text-white"
                        : "border-[#222432] bg-[#0c0d12] text-zinc-400 hover:border-zinc-700"
                    }`}
                  >
                    <span className="font-medium">{tpl.label}</span>
                    <span className={`text-[11px] ${tpl.highlightClass}`}>{tpl.sample}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Card 4: Language, Resolution & Brand Kit */}
          <div className="rounded-2xl border border-[#222432] bg-[#111218] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Export &amp; Brand
              </span>
              <span className="font-mono text-[10px] text-zinc-400">{config.resolution.toUpperCase()}</span>
            </div>

            <div className="space-y-2">
              <div className="relative">
                <Languages className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <select
                  value={config.caption_language}
                  onChange={(e) => setConfig({ ...config, caption_language: e.target.value })}
                  className="w-full rounded-lg border border-[#222432] bg-[#0c0d12] py-2 pl-8 pr-2 text-xs text-white"
                >
                  <option value="en">English (en)</option>
                  <option value="auto">Auto Detect Language</option>
                  <option value="es">Spanish (es)</option>
                  <option value="fr">French (fr)</option>
                  <option value="de">German (de)</option>
                  <option value="hi">Hindi (hi)</option>
                  <option value="ja">Japanese (ja)</option>
                </select>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#222432] bg-[#0c0d12] px-3 py-2 text-xs text-zinc-300">
                <span>Auto-translate to English</span>
                <input
                  type="checkbox"
                  checked={config.auto_translate}
                  onChange={(e) => setConfig({ ...config, auto_translate: e.target.checked })}
                  className="accent-violet-500"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                {(["1080p", "4k"] as const).map((res) => (
                  <button
                    key={res}
                    type="button"
                    onClick={() => setConfig({ ...config, resolution: res })}
                    className={`rounded-lg border py-1.5 font-mono text-xs font-medium transition ${
                      config.resolution === res
                        ? "border-violet-500 bg-violet-500/20 text-white"
                        : "border-[#222432] bg-[#0c0d12] text-zinc-400"
                    }`}
                  >
                    {res.toUpperCase()}
                  </button>
                ))}
              </div>

              <select
                value={config.brand_kit_id ?? ""}
                onChange={(e) => setConfig({ ...config, brand_kit_id: e.target.value || null })}
                className="w-full rounded-lg border border-[#222432] bg-[#0c0d12] px-2.5 py-2 text-xs text-white"
              >
                <option value="">Default ClipForge Brand Kit</option>
                {brandKits.map((bk) => (
                  <option key={bk.id} value={bk.id}>
                    {bk.name} ({bk.font_family})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </form>

      {/* Recent Projects Strip */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Recent Projects</h2>
          <Link
            href="/projects"
            className="inline-flex items-center gap-1 text-xs font-medium text-violet-400 hover:text-violet-300"
          >
            View All <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {recentProjects.length === 0 ? (
          <div className="rounded-2xl border border-[#222432] bg-[#111218]/60 p-8 text-center text-xs text-zinc-500">
            No projects created yet — paste a YouTube URL or drop a video above to generate your first batch of viral 9:16 shorts.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-3">
            {recentProjects.map((proj) => (
              <Link
                key={proj.id}
                href={`/projects/${proj.id}`}
                className="group overflow-hidden rounded-2xl border border-[#222432] bg-[#111218] transition hover:border-violet-500/50"
              >
                <div className="relative h-36 w-full bg-[#09090d]">
                  {proj.clips[0]?.thumbnail_path ? (
                    <img
                      src={mediaUrl(proj.clips[0].thumbnail_path)}
                      alt={proj.title}
                      className="h-full w-full object-cover opacity-80 transition group-hover:opacity-100"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center bg-gradient-to-br from-violet-950/30 to-zinc-950">
                      <Film className="h-7 w-7 text-zinc-700" />
                    </div>
                  )}
                  <span
                    className={`absolute left-3 top-3 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold backdrop-blur ${
                      proj.status === "COMPLETED"
                        ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                        : proj.status === "FAILED"
                        ? "bg-red-500/20 text-red-300 border border-red-500/30"
                        : "bg-violet-500/20 text-violet-300 border border-violet-500/30"
                    }`}
                  >
                    {proj.status === "COMPLETED" && <CheckCircle2 className="h-3 w-3" />}
                    {proj.status}
                  </span>
                </div>
                <div className="p-4 space-y-1.5">
                  <h3 className="truncate text-sm font-semibold text-white group-hover:text-violet-300">
                    {proj.title}
                  </h3>
                  <div className="flex items-center justify-between text-[11px] text-zinc-500">
                    <span className="inline-flex items-center gap-1">
                      <Flame className="h-3 w-3 text-amber-400" />
                      {proj.clips.length} clips
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Clock className="h-3 w-3" />
                      {proj.duration_sec ? `${Math.round(proj.duration_sec)}s` : proj.source_type}
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
