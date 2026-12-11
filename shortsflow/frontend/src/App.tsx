import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import {
  createJobFromPathOrUrl,
  deleteJob,
  getAutomationSettings,
  getHealth,
  listJobs,
  retryJob,
  updateAutomationSettings,
  updateJob,
  uploadVideoJob,
} from './api';
import { AutopilotView } from './components/AutopilotView';
import { BrandKitView } from './components/BrandKitView';
import { CalendarView } from './components/CalendarView';
import { CreateView } from './components/CreateView';
import { DashboardView } from './components/DashboardView';
import { ExportModal } from './components/ExportModal';
import { Header } from './components/Header';
import { InspectorView } from './components/InspectorView';
import { LibraryView } from './components/LibraryView';
import { MobileNav } from './components/MobileNav';
import { PresetsModal } from './components/PresetsModal';
import { ResultsView } from './components/ResultsView';
import { Sidebar } from './components/Sidebar';
import { INITIAL_BRAND_KIT } from './data/captionPresets';
import { buildStudioClip, saveStudioClip } from './utils/studioClip';
import type {
  AutomationSettings,
  ClipRecord,
  HealthInfo,
  JobRecord,
  NavTab,
} from './types';
import type {
  BrandKitConfig,
  CaptionPreset,
  ClipData,
} from './types/studio';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [quickUrl, setQuickUrl] = useState<string | undefined>(undefined);
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    localStorage.getItem('sf-theme') === 'light' ? 'light' : 'dark'
  );
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [activeJobTitle, setActiveJobTitle] = useState<string | undefined>(undefined);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [autoSettings, setAutoSettings] = useState<AutomationSettings | null>(null);

  // Studio Inspector state
  const [studioClips, setStudioClips] = useState<ClipData[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [brandKit, setBrandKit] = useState<BrandKitConfig>(INITIAL_BRAND_KIT);

  // Studio Modals
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const activeClip = useMemo(
    () => studioClips.find((c) => c.id === activeClipId) ?? null,
    [studioClips, activeClipId]
  );
  // Backend records of the clips open in the editor, so Reset can rebuild them from scratch.
  const studioRecords = useRef(new Map<string, ClipRecord>());

  const handleUpdateStudioClip = useCallback(
    (clipId: string, updater: (prev: ClipData) => ClipData) => {
      setStudioClips((prev) => prev.map((c) => (c.id === clipId ? updater(c) : c)));
    },
    []
  );

  const handleResetStudioClip = useCallback(
    (clipId: string) => {
      const record = studioRecords.current.get(clipId);
      if (!record) return;
      const fresh = buildStudioClip(
        record,
        autoSettings?.brand_kit ?? null,
        jobs.find((j) => j.id === record.job_id)?.subtitle_mode,
        false
      );
      setStudioClips((prev) => prev.map((c) => (c.id === clipId ? fresh : c)));
    },
    [autoSettings, jobs]
  );

  const handleSelectPreset = (preset: CaptionPreset) => {
    if (!activeClip) return;
    handleUpdateStudioClip(activeClip.id, (prev) => ({
      ...prev,
      presetName: preset.name,
      template: preset.template,
      typeface: preset.typeface,
      textCase: preset.textCase,
      keywordHighlight: preset.highlightColor,
    }));
    showToast(`Applied "${preset.name}" captions`);
  };

  const handleSyncBrandKit = () => {
    if (studioClips.length === 0) {
      showToast('No clips are open in the editor. New clips already use the Brand Kit.');
      return;
    }
    setStudioClips((prev) =>
      prev.map((c) => ({
        ...c,
        typeface: brandKit.defaultTypeface,
        textCase: brandKit.defaultTextCase,
        keywordHighlight: brandKit.primaryAccent,
      }))
    );
    showToast(`Brand Kit applied to ${studioClips.length} open clip(s)`);
  };

  // Open a generated clip in the editor, with the rest of its project in the clip switcher.
  const handleOpenClipInInspector = (clip: ClipRecord, jobClips: ClipRecord[]) => {
    const editable = jobClips.filter((c) => c.status === 'READY' || c.status === 'APPROVED' || c.id === clip.id);
    const jobSubtitleMode = jobs.find((j) => j.id === clip.job_id)?.subtitle_mode;
    editable.forEach((c) => studioRecords.current.set(c.id, c));
    setStudioClips((prev) => [
      ...prev.filter((c) => c.projectId !== clip.job_id),
      // Keep unsaved edits of clips that were already open.
      ...editable.map(
        (c) => prev.find((p) => p.id === c.id) ?? buildStudioClip(c, autoSettings?.brand_kit ?? null, jobSubtitleMode)
      ),
    ]);
    setActiveClipId(clip.id);
    setActiveTab('inspector');
  };

  const handleSaveStudioClip = useCallback(async (clip: ClipData) => {
    const updated = await saveStudioClip(clip);
    studioRecords.current.set(clip.id, updated);
    setJobs((prev) =>
      prev.map((j) =>
        j.id === updated.job_id
          ? { ...j, clips: j.clips.map((c) => (c.id === updated.id ? updated : c)) }
          : j
      )
    );
  }, []);

  const refreshJobs = async () => {
    try {
      const items = await listJobs();
      setJobs(items);
      if (!activeJobId && items.length > 0) {
        setActiveJobId(items[0].id);
        setActiveJobTitle(items[0].title);
      }
    } catch {
      // backend starting
    }
  };

  useEffect(() => {
    getHealth().then(setHealth);
    getAutomationSettings()
      .then((cfg) => {
        setAutoSettings(cfg);
        if (cfg.brand_kit) setBrandKit({ ...INITIAL_BRAND_KIT, ...cfg.brand_kit });
        // Daily posting limits count days in the creator's own time zone: keep the backend in sync.
        const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (browserTz && cfg.timezone !== browserTz) {
          updateAutomationSettings({ timezone: browserTz }).then(setAutoSettings).catch(() => {});
        }
      })
      .catch(() => {});
    refreshJobs();
  }, []);

  // Brand Kit edits are saved to the backend (debounced) so renders use them and they survive reloads.
  const [brandKitSave, setBrandKitSave] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const brandKitTimer = useRef<number | undefined>(undefined);
  const handleUpdateBrandKit = (next: BrandKitConfig) => {
    setBrandKit(next);
    setBrandKitSave('saving');
    window.clearTimeout(brandKitTimer.current);
    brandKitTimer.current = window.setTimeout(async () => {
      try {
        const cfg = await updateAutomationSettings({ brand_kit: next });
        setAutoSettings(cfg);
        setBrandKitSave('saved');
      } catch {
        setBrandKitSave('error');
      }
    }, 600);
  };

  // Each screen opens at its top, not at the scroll position of the previous one.
  // Braces matter: newer browsers return a Promise from scrollTo, which React would treat as a cleanup.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [activeTab]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'light') {
      root.classList.add('light');
      root.classList.remove('dark');
    } else {
      root.classList.add('dark');
      root.classList.remove('light');
    }
    localStorage.setItem('sf-theme', theme);
  }, [theme]);

  const editorOpen = activeTab === 'inspector' && activeClip !== null;
  const totalClips = jobs.reduce((acc, j) => acc + j.clips.length, 0);

  return (
    <div className="min-h-screen bg-surface-container-lowest text-on-surface">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={(t) => setActiveTab(t)}
        totalJobs={jobs.length}
        totalClips={totalClips}
        autopilotEnabled={Boolean(autoSettings?.autopilot_enabled)}
        onOpenPresets={editorOpen ? () => setPresetsOpen(true) : undefined}
        onOpenExport={editorOpen ? () => setExportOpen(true) : undefined}
      />

      <Header
        activeTab={activeTab}
        activeJobTitle={activeJobTitle}
        health={health}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onNewJob={() => setActiveTab('create')}
        onOpenPresets={editorOpen ? () => setPresetsOpen(true) : undefined}
        onOpenExport={editorOpen ? () => setExportOpen(true) : undefined}
      />

      <main className="lg:pl-60 pt-16 pb-20 lg:pb-0">
        <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
          {activeTab === 'dashboard' && (
            <DashboardView
              onNavigate={setActiveTab}
              onStartUrlAutomation={(url) => {
                setQuickUrl(url);
                setActiveTab('create');
              }}
              onOpenJob={(id) => {
                const found = jobs.find((j) => j.id === id);
                setActiveJobId(id);
                setActiveJobTitle(found?.title);
                setActiveTab('results');
              }}
            />
          )}

          {activeTab === 'create' && (
            <CreateView
              recentJobs={jobs}
              initialUrl={quickUrl}
              onSubmitUpload={async (params) => {
                const job = await uploadVideoJob(params);
                setJobs((prev) => [job, ...prev]);
                setActiveJobId(job.id);
                setActiveJobTitle(job.title);
                setActiveTab('results');
                showToast(`Started pipeline job for "${job.title}"`);
              }}
              onSubmitPathOrUrl={async (params) => {
                const job = await createJobFromPathOrUrl(params);
                setJobs((prev) => [job, ...prev]);
                setActiveJobId(job.id);
                setActiveJobTitle(job.title);
                setActiveTab('results');
                showToast(`Started pipeline job for "${job.title}"`);
              }}
              onOpenJob={(id) => {
                const found = jobs.find((j) => j.id === id);
                setActiveJobId(id);
                setActiveJobTitle(found?.title);
                setActiveTab('results');
              }}
            />
          )}

          {activeTab === 'results' && activeJobId && (
            <ResultsView
              jobId={activeJobId}
              onJobLoaded={(j) => {
                setActiveJobTitle(j.title);
                setJobs((prev) => prev.map((item) => (item.id === j.id ? j : item)));
              }}
              onOpenSchedule={() => setActiveTab('calendar')}
              onOpenInspector={handleOpenClipInInspector}
            />
          )}

          {activeTab === 'results' && !activeJobId && (
            <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-10 text-center text-sm text-on-surface-variant">
              No job selected yet. Upload or choose a video in Create to generate Shorts.
            </div>
          )}

          {activeTab === 'inspector' && !activeClip && (
            <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-10 text-center text-sm text-on-surface-variant">
              No clip is open. Go to Clip Studio and press <strong>Edit clip</strong> on any finished clip.
            </div>
          )}

          {activeTab === 'inspector' && activeClip && (
            <InspectorView
              projectTitle={jobs.find((j) => j.id === activeClip.projectId)?.title || 'Project'}
              clips={studioClips.filter((c) => c.projectId === activeClip.projectId)}
              activeClip={activeClip}
              brandKit={brandKit}
              onSelectClip={setActiveClipId}
              onUpdateClip={handleUpdateStudioClip}
              onResetClip={handleResetStudioClip}
              onSaveClip={handleSaveStudioClip}
              onBackToProject={() => {
                setActiveJobId(activeClip.projectId);
                setActiveTab('results');
              }}
              onOpenExport={() => setExportOpen(true)}
              onOpenPresets={() => setPresetsOpen(true)}
              onShowToast={showToast}
            />
          )}

          {activeTab === 'brandkit' && (
            <BrandKitView
              brandKit={brandKit}
              onUpdateBrandKit={handleUpdateBrandKit}
              onApplyToAllClips={handleSyncBrandKit}
              saveStatus={brandKitSave}
            />
          )}

          {activeTab === 'library' && (
            <LibraryView
              jobs={jobs}
              onOpenJob={(id) => {
                const found = jobs.find((j) => j.id === id);
                setActiveJobId(id);
                setActiveJobTitle(found?.title);
                setActiveTab('results');
              }}
              onRenameJob={async (id, title) => {
                try {
                  const updated = await updateJob(id, { title });
                  setJobs((prev) => prev.map((j) => (j.id === id ? updated : j)));
                  if (activeJobId === id) setActiveJobTitle(updated.title);
                  showToast('Project renamed');
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Could not rename project');
                }
              }}
              onRetryJob={async (id) => {
                try {
                  const updated = await retryJob(id);
                  setJobs((prev) => prev.map((j) => (j.id === id ? updated : j)));
                  showToast('Retrying project processing...');
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Could not retry project');
                }
              }}
              onDeleteJob={async (id) => {
                try {
                  await deleteJob(id);
                  setJobs((prev) => {
                    const remaining = prev.filter((j) => j.id !== id);
                    if (activeJobId === id) {
                      setActiveJobId(remaining[0]?.id ?? null);
                      setActiveJobTitle(remaining[0]?.title);
                    }
                    return remaining;
                  });
                  setStudioClips((prev) => prev.filter((c) => c.projectId !== id));
                  showToast('Project and source video files deleted');
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Could not delete project');
                }
              }}
              onNewJob={() => setActiveTab('create')}
            />
          )}

          {activeTab === 'calendar' && <CalendarView />}

          {activeTab === 'autopilot' && (
            <AutopilotView
              health={health}
              onSettingsChanged={setAutoSettings}
              onOpenJob={(id) => {
                setActiveJobId(id);
                setActiveTab('results');
              }}
            />
          )}
        </div>
      </main>

      <MobileNav activeTab={activeTab} onSelectTab={setActiveTab} />

      {/* Global Presets Modal */}
      {presetsOpen && (
        <PresetsModal
          isOpen={presetsOpen}
          activePresetName={activeClip?.presetName || ''}
          onSelectPreset={handleSelectPreset}
          onClose={() => setPresetsOpen(false)}
        />
      )}

      {/* Global Export Modal */}
      {exportOpen && activeClip && (
        <ExportModal
          isOpen={exportOpen}
          clip={activeClip}
          onSaveClip={handleSaveStudioClip}
          onCompleteRender={() => showToast('Export finished')}
          onClose={() => setExportOpen(false)}
        />
      )}

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-20 right-4 lg:bottom-6 lg:right-6 z-50 flex items-center gap-2 rounded-xl bg-surface-container-high px-4 py-3 text-sm font-medium text-on-surface shadow-2xl ring-1 ring-primary/40 backdrop-blur-md animate-in fade-in slide-in-from-bottom-2 duration-200">
          <CheckCircle2 className="h-4 w-4 text-tertiary shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
