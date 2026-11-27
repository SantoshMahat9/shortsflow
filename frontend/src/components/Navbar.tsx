"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  Cpu,
  FolderKanban,
  Palette,
  Plus,
  Search,
  Sparkles,
  Zap,
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/", label: "Create", icon: Sparkles },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/brand-kit", label: "Brand Kit", icon: Palette },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="flex min-h-screen bg-[#09090d] text-zinc-100">
      {/* Left Studio Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col justify-between border-r border-[#222432] bg-[#0c0d12]/95 px-3 py-4 lg:flex">
        <div className="space-y-6">
          {/* Brand */}
          <Link href="/" className="flex items-center gap-2.5 px-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 via-purple-600 to-fuchsia-600 shadow-lg shadow-violet-600/30">
              <Zap className="h-4.5 w-4.5 text-white" />
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="text-base font-bold tracking-tight text-white">ClipForge</span>
                <span className="rounded bg-violet-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-violet-300 border border-violet-500/30">
                  Studio
                </span>
              </div>
              <span className="text-[11px] text-zinc-500">AI Video Repurposing</span>
            </div>
          </Link>

          {/* Navigation */}
          <nav className="space-y-1">
            <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Workspace
            </div>
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/" ? pathname === "/" : pathname?.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all ${
                    active
                      ? "border border-violet-500/30 bg-violet-500/15 text-white shadow-sm shadow-violet-500/10"
                      : "border border-transparent text-zinc-400 hover:bg-[#161821] hover:text-zinc-200"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className={`h-4 w-4 ${active ? "text-violet-400" : "text-zinc-500"}`} />
                    {item.label}
                  </span>
                  {active && <span className="h-1.5 w-1.5 rounded-full bg-violet-400" />}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Bottom Engine Status Card */}
        <div className="rounded-2xl border border-[#222432] bg-[#111218] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <Cpu className="h-3.5 w-3.5 text-emerald-400" />
              Engine Ready
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Online
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-zinc-500">
            faster-whisper · librosa RMS · Claude Sonnet 5.5 · pgvector
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
            <div className="h-full w-4/5 rounded-full bg-gradient-to-r from-violet-500 to-emerald-400" />
          </div>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Studio Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[#222432] bg-[#0c0d12]/85 px-4 backdrop-blur-md sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-2 lg:hidden">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-600">
                <Zap className="h-4 w-4 text-white" />
              </div>
              <span className="text-sm font-bold text-white">ClipForge</span>
            </Link>
            <div className="hidden items-center gap-2 rounded-lg border border-[#222432] bg-[#111218] px-2.5 py-1 text-xs text-zinc-400 sm:flex">
              <span className="h-2 w-2 rounded-full bg-violet-500" />
              <span>AI Shorts Studio</span>
              <span className="text-zinc-600">/</span>
              <span className="text-zinc-200 font-medium">
                {pathname === "/"
                  ? "Create Clips"
                  : pathname?.startsWith("/projects/")
                  ? "Project Studio"
                  : pathname?.startsWith("/projects")
                  ? "Project Library"
                  : pathname?.startsWith("/brand-kit")
                  ? "Brand Kit"
                  : "Social Calendar"}
              </span>
            </div>
          </div>

          {/* Mobile quick nav */}
          <div className="flex items-center gap-2">
            <Link
              href="/projects"
              className="hidden items-center gap-1.5 rounded-lg border border-[#222432] bg-[#111218] px-3 py-1.5 text-xs text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 sm:inline-flex"
            >
              <Search className="h-3.5 w-3.5" />
              Browse Library
            </Link>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white shadow shadow-violet-600/25 hover:bg-violet-500"
            >
              <Plus className="h-3.5 w-3.5" />
              New Clip
            </Link>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1380px] flex-1 px-4 py-6 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
