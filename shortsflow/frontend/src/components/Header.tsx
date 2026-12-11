import React from 'react';
import { Download, Moon, Plus, Sparkles, Sun } from 'lucide-react';
import type { HealthInfo, NavTab } from '../types';
import { AccountMenu } from './AccountMenu';
import { BrandLogo } from './BrandLogo';

interface HeaderProps {
  activeTab: NavTab;
  activeJobTitle?: string;
  health: HealthInfo | null;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onNewJob: () => void;
  onOpenPresets?: () => void;
  onOpenExport?: () => void;
}

const LABELS: Record<NavTab, string> = {
  dashboard: 'Automation Dashboard',
  create: 'Create Shorts',
  library: 'Projects Library',
  results: 'Clip Studio',
  inspector: 'Clip Editor',
  brandkit: 'Brand Kit Studio',
  calendar: 'YouTube Schedule & Upload History',
  autopilot: 'Automation & API Settings',
};

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  activeJobTitle,
  health,
  theme,
  onToggleTheme,
  onNewJob,
  onOpenPresets,
  onOpenExport,
}) => {
  return (
    <header className="fixed top-0 left-0 lg:left-60 right-0 h-16 bg-surface-container-lowest/85 backdrop-blur-xl z-30 px-4 sm:px-6 flex items-center justify-between gap-4 border-b border-outline-variant/15">
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 lg:hidden">
          <BrandLogo className="h-7 w-7" />
          <span className="font-headline font-bold text-sm">ShortsFlow</span>
        </div>
        <div className="flex items-center gap-2 text-[12px] text-on-surface-variant min-w-0">
          <span className={`h-2 w-2 rounded-full ${health ? 'bg-tertiary' : 'bg-amber-400'}`} />
          <span className="hidden sm:inline">
            {health
              ? `Whisper: ${health.transcribe_backend === 'groq' && health.groq_configured ? 'Groq Turbo' : 'Local int8'}`
              : 'Connecting API...'}
          </span>
          {health && !health.anthropic_configured && (
            <span
              title="ANTHROPIC_API_KEY is not set in shortsflow/.env, so clips and virality scores come from a simple text heuristic instead of Claude. Add the key and restart the backend."
              className="hidden sm:inline-flex items-center rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300"
            >
              AI clip picking off: no Claude key
            </span>
          )}
          <span className="text-outline-variant hidden sm:inline">/</span>
          <span className="text-on-surface font-medium truncate">
            {activeTab === 'results' && activeJobTitle ? activeJobTitle : LABELS[activeTab]}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {onOpenPresets && (
          <button
            type="button"
            onClick={onOpenPresets}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-outline-variant/25 bg-surface-container px-3 py-1.5 text-xs font-semibold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            Presets
          </button>
        )}
        {onOpenExport && (
          <button
            type="button"
            onClick={onOpenExport}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-outline-variant/25 bg-surface-container px-3 py-1.5 text-xs font-semibold text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-tertiary" />
            Export
          </button>
        )}
        <button
          type="button"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          className="inline-flex items-center justify-center rounded-lg border border-outline-variant/25 bg-surface-container p-2 text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="h-3.5 w-3.5 text-amber-300" /> : <Moon className="h-3.5 w-3.5 text-primary" />}
        </button>
        <button
          type="button"
          onClick={onNewJob}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary-container px-3.5 py-2 text-xs font-semibold text-white hover:brightness-110 transition cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          New Video
        </button>
        <AccountMenu />
      </div>
    </header>
  );
};
