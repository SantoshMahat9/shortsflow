import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import {
  createJobFromPathOrUrl,
  getAutomationSettings,
  getHealth,
  listJobs,
  mediaUrl,
  updateAutomationSettings,
  uploadVideoJob,
} from './api';
import { AutopilotView } from './components/AutopilotView';
import { BrandKitView } from './components/BrandKitView';
import { CalendarView } from './components/CalendarView';
import { CreateView } from './components/CreateView';
import { ExportModal } from './components/ExportModal';
import { Header } from './components/Header';
import { InspectorView } from './components/InspectorView';
import { LibraryView } from './components/LibraryView';
import { PresetsModal } from './components/PresetsModal';
import { ResultsView } from './components/ResultsView';
import { Sidebar } from './components/Sidebar';
import { UpgradeModal } from './components/UpgradeModal';
import {
  INITIAL_BRAND_KIT,
  INITIAL_CLIPS,
  STUDIO_IMAGES,
} from './data/mockStudioData';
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
  TranscriptWord,
} from './types/studio';

function generateWordsForClip(clip: ClipRecord): TranscriptWord[] {
  if (clip.words && clip.words.length > 0) {
    const baseOffset = clip.start_sec || 0;
    const fillerSet = new Set(['um', 'uh', 'like', 'you know', 'basically', 'actually']);
    return clip.words.map((w, i) => {
      const start = Math.max(0, +(w.start - baseOffset).toFixed(2));
      const end = Math.max(start + 0.1, +(w.end - baseOffset).toFixed(2));
      const cleanText = (w.word || '').trim();
      const lower = cleanText.toLowerCase().replace(/[^a-z]/g, '');
      const isFiller = fillerSet.has(lower);
      return {
        id: `w-${clip.id}-${i}`,
        text: cleanText,
        start,
        end,
        isHookWord: start <= 3.2,
        highlight: (i === 0 || i % 5 === 0) ? 'yellow' : null,
        isFiller,
      };
    });
  }

  const sentence = `${clip.hook_title || 'Watch this moment'} ${clip.title || ''} ${clip.reason || 'High engagement reaction'}`.trim();
  const rawWords = sentence.split(/\s+/).filter(Boolean);
  const duration = Math.max(8, clip.end_sec - clip.start_sec);
  const wordDuration = Math.min(0.55, duration / Math.max(rawWords.length, 1));

  return rawWords.slice(0, 40).map((w, i) => {
    const start = +(i * wordDuration).toFixed(2);
    const end = +(start + wordDuration * 0.88).toFixed(2);
    return {
      id: `w-${clip.id}-${i}`,
      text: w,
      start,
      end,
      isHookWord: i === 0,
      highlight: (i === 0 || i % 4 === 0) ? 'yellow' : null,
    };
  });
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('create');
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [activeJobTitle, setActiveJobTitle] = useState<string | undefined>(undefined);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [autoSettings, setAutoSettings] = useState<AutomationSettings | null>(null);

  // Studio Inspector state
  const [studioClips, setStudioClips] = useState<ClipData[]>(INITIAL_CLIPS);
  const [activeClipId, setActiveClipId] = useState<string>('clip-02');
  const [brandKit, setBrandKit] = useState<BrandKitConfig>(INITIAL_BRAND_KIT);

  // Studio Modals
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const activeClip = useMemo(
    () => studioClips.find((c) => c.id === activeClipId) || studioClips[0],
    [studioClips, activeClipId]
  );

  const handleUpdateStudioClip = useCallback(
    (clipId: string, updater: (prev: ClipData) => ClipData) => {
      setStudioClips((prev) => prev.map((c) => (c.id === clipId ? updater(c) : c)));
    },
    []
  );

  const handleResetStudioClip = useCallback((clipId: string) => {
    const original = INITIAL_CLIPS.find((c) => c.id === clipId);
    if (!original) return;
    setStudioClips((prev) => prev.map((c) => (c.id === clipId ? original : c)));
  }, []);

  const handleSelectPreset = (preset: CaptionPreset) => {
    if (!activeClip) return;
    handleUpdateStudioClip(activeClip.id, (prev) => ({
      ...prev,
      presetName: preset.name,
      typeface: preset.typeface,
      textCase: preset.textCase,
      keywordHighlight: preset.highlightColor,
      autoInsertEmojis: preset.autoEmojis,
    }));
    showToast(`Applied "${preset.name}" caption style to Timeline Studio`);
  };

  const handleSyncBrandKit = () => {
    setStudioClips((prev) =>
      prev.map((c) => ({
        ...c,
        typeface: brandKit.defaultTypeface,
        textCase: brandKit.defaultTextCase,
        keywordHighlight: brandKit.primaryAccent,
        autoInsertEmojis: brandKit.autoEmojis,
      }))
    );
    showToast('Synced Brand Kit typography & colors across Studio Inspector');
  };

  // Convert a backend generated clip into Timeline Studio Inspector
  const handleOpenClipInInspector = (clip: ClipRecord) => {
    const duration = Math.max(8, Math.round(clip.end_sec - clip.start_sec));
    const convertedId = `studio-${clip.id}`;
    const videoUrl = clip.video_path ? mediaUrl(clip.video_path) : null;
    const thumbUrl = clip.thumbnail_path ? mediaUrl(clip.thumbnail_path) : STUDIO_IMAGES.mainSpeaker;

    const existing = studioClips.find((c) => c.id === convertedId);
    if (existing) {
      setStudioClips((prev) =>
        prev.map((c) =>
          c.id === convertedId
            ? { ...c, videoUrl, thumbnailUrl: thumbUrl, speakerImage: thumbUrl }
            : c
        )
      );
      setActiveClipId(convertedId);
      setActiveTab('inspector');
      showToast(`Loaded "${clip.title}" into Timeline Inspector`);
      return;
    }

    const words = generateWordsForClip(clip);

    const savedState = (clip.editor_state || {}) as any;

    const newStudioClip: ClipData = {
      id: convertedId,
      projectId: clip.job_id,
      number: String(clip.rank),
      title: clip.title || clip.hook_title || `Clip #${clip.rank}`,
      viralityScore: clip.virality_score,
      hookRankLabel: 'Viral Tier S',
      hookDiagnosticsScore: Math.min(99, Math.round(clip.virality_score * 1.05)),
      hookSummary: clip.reason || 'High conversational engagement & fast pacing',
      retentionDeltaLabel: '+14.2% vs avg',
      retentionCurve: [85, 92, 94, 89, 84, 82, 88, 91, 87, 85],
      pacingWpm: 178,
      pacingLabel: '178 wpm · Fast',
      rewatchScore: 8.9,
      rewatchLabel: 'High Loop',
      duration,
      initialPlayhead: 0,
      videoUrl,
      thumbnailUrl: thumbUrl,
      speakerImage: thumbUrl,
      secondarySpeakerImage: thumbUrl,
      presetName:
        clip.caption_template === 'hormozi'
          ? 'Hormozi Pop'
          : clip.caption_template === 'beast'
            ? 'MrBeast Energy'
            : clip.caption_template === 'karaoke'
              ? 'Karaoke Bounce'
              : clip.caption_template === 'box'
                ? 'Minimal Box'
                : 'Clean Subtitles',
      typeface: savedState.typeface || brandKit.defaultTypeface || 'Montserrat Black',
      textCase: savedState.text_case || brandKit.defaultTextCase || 'uppercase',
      keywordHighlight: savedState.keyword_highlight || brandKit.primaryAccent || 'yellow',
      autoInsertEmojis: savedState.auto_insert_emojis ?? (brandKit.autoEmojis ?? true),
      hudMode: 'clean',
      reframeMode: savedState.reframe_mode || 'auto-follow',
      aspectRatio: savedState.aspect_ratio || '9:16',
      trimStart: savedState.trim_start ?? 0,
      trimEnd: savedState.trim_end ?? duration,
      splitPoints: [],
      segments: savedState.segments || [
        {
          id: `seg-${clip.id}-1`,
          label: 'Hook Opening',
          badgeText: 'Hook Zone',
          badgeTone: 'tertiary',
          start: 0,
          end: Math.min(duration, 3.2),
          words: words.slice(0, 8),
        },
        {
          id: `seg-${clip.id}-2`,
          label: 'Core Climax',
          badgeText: 'Engagement Peak',
          badgeTone: 'primary',
          start: Math.min(duration, 3.2),
          end: duration,
          words: words.slice(8),
        },
      ],
      brollItems: savedState.broll_items || [
        {
          id: `broll-${clip.id}-1`,
          label: 'B-Roll Cutaway',
          icon: 'sparkles',
          start: 1.5,
          duration: 2.0,
          imageUrl: STUDIO_IMAGES.brollServer,
        },
      ],
      sfxMarkers: savedState.sfx_markers || [
        { id: `sfx-${clip.id}-1`, label: 'Whoosh Hit', time: 0.5, type: 'whoosh' },
        { id: `sfx-${clip.id}-2`, label: 'Bass Boom', time: Math.min(duration - 1, 3.5), type: 'boom' },
      ],
      speechChunks: savedState.speech_chunks || [
        {
          id: `chunk-${clip.id}-1`,
          text: clip.hook_title || 'Watch this moment unfold',
          start: 0,
          end: Math.min(duration, 3.2),
          isClimax: true,
        },
      ],
    };

    setStudioClips((prev) => [newStudioClip, ...prev]);
    setActiveClipId(newStudioClip.id);
    setActiveTab('inspector');
    showToast(`Loaded Clip #${clip.rank} into Timeline Inspector`);
  };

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

  const totalClips = jobs.reduce((acc, j) => acc + j.clips.length, 0);

  return (
    <div className="min-h-screen bg-surface-container-lowest text-on-surface">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={(t) => setActiveTab(t)}
        totalJobs={jobs.length}
        totalClips={totalClips}
        autopilotEnabled={Boolean(autoSettings?.autopilot_enabled)}
        onOpenPresets={() => setPresetsOpen(true)}
        onOpenExport={() => setExportOpen(true)}
      />

      <Header
        activeTab={activeTab}
        activeJobTitle={activeJobTitle}
        health={health}
        onNewJob={() => setActiveTab('create')}
        onSelectTab={(t) => setActiveTab(t)}
        onOpenPresets={() => setPresetsOpen(true)}
        onOpenExport={() => setExportOpen(true)}
      />

      <main className="lg:pl-60 pt-16">
        <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
          {activeTab === 'create' && (
            <CreateView
              recentJobs={jobs}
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
            />
          )}

          {activeTab === 'results' && !activeJobId && (
            <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-10 text-center text-sm text-on-surface-variant">
              No job selected yet. Upload or choose a video in Create to generate Shorts.
            </div>
          )}

          {activeTab === 'inspector' && activeClip && (
            <InspectorView
              projectTitle={activeJobTitle || 'Viral Video Project'}
              clips={studioClips}
              activeClip={activeClip}
              brandKit={brandKit}
              onSelectClip={(cid) => setActiveClipId(cid)}
              onUpdateClip={handleUpdateStudioClip}
              onResetClip={handleResetStudioClip}
              onBackToProjects={() => setActiveTab('library')}
              onScheduleAutopilot={(clip) => {
                showToast(`Scheduled "${clip.title}" to Channel Release Calendar`);
                setActiveTab('calendar');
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
              onNewJob={() => setActiveTab('create')}
            />
          )}

          {activeTab === 'calendar' && <CalendarView />}

          {activeTab === 'autopilot' && (
            <AutopilotView
              onSettingsChanged={setAutoSettings}
              onOpenJob={(id) => {
                setActiveJobId(id);
                setActiveTab('results');
              }}
            />
          )}
        </div>
      </main>

      {/* Global Presets Modal */}
      {presetsOpen && (
        <PresetsModal
          isOpen={presetsOpen}
          activePresetName={activeClip?.presetName || 'Hormozi Pop'}
          onSelectPreset={handleSelectPreset}
          onClose={() => setPresetsOpen(false)}
        />
      )}

      {/* Global Export Modal */}
      {exportOpen && activeClip && (
        <ExportModal
          isOpen={exportOpen}
          clip={activeClip}
          onCompleteRender={() => {
            showToast(`Short rendered and saved successfully!`);
          }}
          onClose={() => setExportOpen(false)}
        />
      )}

      {/* Upgrade / Quota Modal */}
      {upgradeOpen && (
        <UpgradeModal
          isOpen={upgradeOpen}
          currentLimit={60}
          onSelectPlan={(newLimit) => {
            showToast(`Upgraded render quota to ${newLimit} mins / month!`);
            setUpgradeOpen(false);
          }}
          onClose={() => setUpgradeOpen(false)}
        />
      )}

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-xl bg-surface-container-high px-4 py-3 text-sm font-medium text-on-surface shadow-2xl ring-1 ring-primary/40 backdrop-blur-md animate-in fade-in slide-in-from-bottom-2 duration-200">
          <CheckCircle2 className="h-4 w-4 text-tertiary shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
