import React from 'react';
import {
  CalendarDays,
  Download,
  Film,
  FolderKanban,
  LayoutDashboard,
  Palette,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { NavTab } from '../types';
import { BrandLogo } from './BrandLogo';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  totalJobs: number;
  totalClips: number;
  autopilotEnabled: boolean;
  onOpenPresets?: () => void;
  onOpenExport?: () => void;
}

/** `short` is the label in the phone menu (MobileNav). */
export const NAV_ITEMS: { id: NavTab; label: string; short: string; icon: typeof Sparkles }[] = [
  { id: 'dashboard', label: 'Dashboard', short: 'Home', icon: LayoutDashboard },
  { id: 'create', label: 'Create', short: 'Create', icon: Sparkles },
  { id: 'results', label: 'Clip Studio', short: 'Clips', icon: Film },
  { id: 'inspector', label: 'Editor', short: 'Editor', icon: SlidersHorizontal },
  { id: 'library', label: 'Projects', short: 'Projects', icon: FolderKanban },
  { id: 'brandkit', label: 'Brand Kit', short: 'Brand', icon: Palette },
  { id: 'calendar', label: 'YouTube Schedule', short: 'Schedule', icon: CalendarDays },
  { id: 'autopilot', label: 'Automation', short: 'Auto', icon: Zap },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  totalJobs,
  totalClips,
  autopilotEnabled,
  onOpenPresets,
  onOpenExport,
}) => {
  return (
    <aside className="hidden lg:flex fixed left-0 top-0 h-full w-60 bg-surface-container-low flex-col justify-between p-4 border-r border-outline-variant/20 select-none z-40">
      <div className="flex flex-col gap-6">
        <button
          type="button"
          onClick={() => onSelectTab('create')}
          className="flex items-center justify-between px-1 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <BrandLogo className="h-8 w-8 shrink-0" />
            <span className="font-headline text-[18px] font-bold text-on-surface tracking-tight">
              ShortsFlow
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-code text-[10px] font-semibold uppercase">
            FAST
          </span>
        </button>

        <nav className="flex flex-col gap-1" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg text-left transition-all cursor-pointer ${
                  active
                    ? 'bg-surface-container text-primary font-headline font-semibold shadow-[0_0_16px_rgba(124,58,237,0.22)] ring-1 ring-primary/30'
                    : 'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface font-medium text-[14px]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'autopilot' && autopilotEnabled && (
                  <span className="font-code text-[10px] px-1.5 py-0.5 rounded bg-tertiary/20 text-tertiary">
                    ON
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col gap-3">
        {(onOpenPresets || onOpenExport) && (
          <div className="grid grid-cols-2 gap-2">
            {onOpenPresets && (
              <button
                type="button"
                onClick={onOpenPresets}
                className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface text-[11px] font-semibold transition border border-outline-variant/20 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                <span>Presets</span>
              </button>
            )}
            {onOpenExport && (
              <button
                type="button"
                onClick={onOpenExport}
                className="flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-on-surface-variant hover:text-on-surface text-[11px] font-semibold transition border border-outline-variant/20 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-tertiary" />
                <span>Export</span>
              </button>
            )}
          </div>
        )}

        <div className="p-4 rounded-xl bg-surface-container flex flex-col gap-2 border border-outline-variant/20">
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-on-surface-variant">Local Library</span>
            <span className="font-code text-[11px] text-tertiary font-semibold">{totalClips} Shorts</span>
          </div>
          <div className="font-code text-[12px] text-on-surface">
            {totalJobs} video job{totalJobs === 1 ? '' : 's'}
          </div>
          <p className="text-[11px] text-outline leading-relaxed">
            SHA-256 transcript cache active. Re-runs skip Whisper.
          </p>
        </div>
      </div>
    </aside>
  );
};
