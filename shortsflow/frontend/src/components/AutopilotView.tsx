import React, { useEffect, useState } from 'react';
import { FolderSearch, KeyRound, Loader2, Play, ShieldCheck, Zap } from 'lucide-react';
import {
  getAutomationSettings,
  listAutopilotRuns,
  scanAutopilotFolder,
  updateAutomationSettings,
} from '../api';
import type { AutomationSettings, AutopilotRun, CaptionTemplateId, ClipLengthPreset, HealthInfo, PrivacyStatus } from '../types';

interface AutopilotViewProps {
  health?: HealthInfo | null;
  onSettingsChanged?: (s: AutomationSettings) => void;
  onOpenJob: (jobId: string) => void;
}

export const AutopilotView: React.FC<AutopilotViewProps> = ({ health, onSettingsChanged, onOpenJob }) => {
  const [settings, setSettings] = useState<AutomationSettings | null>(null);
  const [runs, setRuns] = useState<AutopilotRun[]>([]);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [loadError, setLoadError] = useState<string | null>(null);

  const load = async () => {
    try {
      const [cfg, r] = await Promise.all([getAutomationSettings(), listAutopilotRuns()]);
      setSettings(cfg);
      setRuns(r);
      setLoadError(null);
      onSettingsChanged?.(cfg);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not reach the ShortsFlow API');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const patchSettings = async (patch: Partial<AutomationSettings>, successMsg?: string) => {
    try {
      const updated = await updateAutomationSettings(patch);
      setSettings(updated);
      onSettingsChanged?.(updated);
      if (successMsg) setNotice(successMsg);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not save Autopilot settings');
    }
  };

  const handleScanNow = async () => {
    setScanning(true);
    setNotice(null);
    try {
      const created = await scanAutopilotFolder();
      setNotice(
        created.length > 0
          ? `Detected and started ${created.length} new video(s) from watched folder.`
          : 'No new MP4/MOV/WEBM files ready. Files are picked up about 20 seconds after they finish copying.'
      );
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Folder scan failed');
    } finally {
      setScanning(false);
    }
  };

  if (!settings) {
    if (loadError) {
      return (
        <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-5 text-sm text-red-300">
          Could not load Autopilot: {loadError}{' '}
          <button type="button" onClick={load} className="underline cursor-pointer">Retry</button>
        </div>
      );
    }
    return <div className="h-48 rounded-2xl bg-surface-container-low animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-2xl font-bold text-on-surface">Watched Folder Autopilot</h1>
          <p className="text-xs text-on-surface-variant">
            Drop long videos into your watched folder to automatically clip, title, and queue Shorts for YouTube.
          </p>
        </div>

        <button
          type="button"
          onClick={handleScanNow}
          disabled={scanning}
          className="inline-flex items-center gap-2 rounded-xl bg-primary-container px-4 py-2.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
        >
          {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderSearch className="h-4 w-4" />}
          Scan Folder Now
        </button>
      </div>

      {/* Master Toggles */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex items-center justify-between rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-headline text-sm font-bold text-on-surface">
              <Zap className={`h-4 w-4 ${settings.autopilot_enabled ? 'text-tertiary' : 'text-outline'}`} />
              Autopilot Mode
            </div>
            <p className="text-xs text-outline">
              Continuously watches folder for new MP4/MOV/WEBM uploads.
            </p>
          </div>
          <button
            type="button"
            onClick={() => patchSettings({ autopilot_enabled: !settings.autopilot_enabled })}
            className={`rounded-full px-4 py-1.5 font-code text-xs font-bold transition cursor-pointer ${
              settings.autopilot_enabled
                ? 'bg-tertiary text-black'
                : 'bg-surface-container-high text-on-surface-variant'
            }`}
          >
            {settings.autopilot_enabled ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="flex items-center justify-between rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-headline text-sm font-bold text-on-surface">
              <ShieldCheck className="h-4 w-4 text-primary" />
              Review First Before Scheduling
            </div>
            <p className="text-xs text-outline">
              Pause clips in Ready status for your approval, or auto-queue when OFF.
            </p>
          </div>
          <button
            type="button"
            onClick={() => patchSettings({ review_first: !settings.review_first })}
            className={`rounded-full px-4 py-1.5 font-code text-xs font-bold transition cursor-pointer ${
              settings.review_first
                ? 'bg-primary-container text-white'
                : 'bg-surface-container-high text-on-surface-variant'
            }`}
          >
            {settings.review_first ? 'PAUSE FOR REVIEW' : 'AUTO-QUEUE'}
          </button>
        </div>
      </div>

      {/* Watched Folder & Defaults */}
      <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 space-y-4">
        <div>
          <label className="text-xs font-semibold text-on-surface-variant block mb-1.5">
            Watched Folder Path
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={settings.watch_dir}
              onChange={(e) => setSettings({ ...settings, watch_dir: e.target.value })}
              className="flex-1 rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3.5 py-2 font-code text-xs text-on-surface"
            />
            <button
              type="button"
              onClick={() => patchSettings({ watch_dir: settings.watch_dir }, 'Watched folder path saved.')}
              className="rounded-xl bg-surface-container-high px-4 py-2 text-xs font-semibold text-on-surface hover:bg-surface-container-highest cursor-pointer"
            >
              Save Path
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-5">
          <div>
            <label className="text-[11px] text-outline block mb-1">Default Clips</label>
            <input
              type="number"
              min={1}
              max={10}
              value={settings.default_num_clips}
              onChange={(e) => setSettings({ ...settings, default_num_clips: Math.max(1, Math.min(10, Number(e.target.value) || 5)) })}
              onBlur={() => patchSettings({ default_num_clips: settings.default_num_clips }, 'Default clips updated.')}
              className="w-full rounded-xl border border-outline-variant/25 bg-surface-container-lowest px-3 py-2 font-code text-xs text-on-surface"
            />
          </div>
          <div>
            <label className="text-[11px] text-outline block mb-1">Clip Length</label>
            <select
              value={settings.default_clip_length}
              onChange={(e) => patchSettings({ default_clip_length: e.target.value as ClipLengthPreset }, 'Clip length updated.')}
              className="w-full rounded-xl border border-outline-variant/25 bg-surface-container-lowest px-3 py-2 text-xs text-on-surface"
            >
              <option value="<30s">&lt;30s</option>
              <option value="30-60s">30-60s</option>
              <option value="60-90s">60-90s</option>
              <option value="auto">Auto</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-outline block mb-1">Caption Template</label>
            <select
              value={settings.default_caption_template}
              onChange={(e) => patchSettings({ default_caption_template: e.target.value as CaptionTemplateId }, 'Default caption template saved.')}
              className="w-full rounded-xl border border-outline-variant/25 bg-surface-container-lowest px-3 py-2 text-xs text-on-surface"
            >
              <option value="hormozi">Hormozi</option>
              <option value="karaoke">Karaoke</option>
              <option value="beast">Beast</option>
              <option value="box">Box</option>
              <option value="clean">Clean</option>
            </select>
          </div>
          <div>
            <label className="text-[11px] text-outline block mb-1">Language</label>
            <input
              type="text"
              value={settings.default_language}
              onChange={(e) => setSettings({ ...settings, default_language: e.target.value })}
              onBlur={() => patchSettings({ default_language: settings.default_language || 'en' }, 'Default language saved.')}
              className="w-full rounded-xl border border-outline-variant/25 bg-surface-container-lowest px-3 py-2 font-code text-xs text-on-surface"
            />
          </div>
          <div>
            <label className="text-[11px] text-outline block mb-1">Publish Hour</label>
            <select
              value={settings.default_publish_hour}
              onChange={(e) => patchSettings({ default_publish_hour: Number(e.target.value) }, 'Publish hour saved.')}
              className="w-full rounded-xl border border-outline-variant/25 bg-surface-container-lowest px-3 py-2 font-code text-xs text-on-surface"
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 pt-2 border-t border-outline-variant/20">
          {[
            { key: 'auto_titles' as const, label: 'Auto Title Generation', desc: 'Generate 3–5 SEO titles per Short' },
            { key: 'auto_descriptions' as const, label: 'Auto Description & Tags', desc: 'Write hashtags, tags & summary' },
            { key: 'auto_captions' as const, label: 'Auto Animated Captions', desc: 'Burn styled subtitles in 9:16 renders' },
            { key: 'auto_schedule' as const, label: 'Auto Smart Scheduling', desc: 'Assign non-colliding daily time slots' },
            { key: 'auto_upload' as const, label: 'Auto YouTube Upload', desc: 'Upload scheduled Shorts automatically' },
          ].map((item) => {
            const on = settings[item.key] !== false && Boolean(settings[item.key]);
            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 rounded-xl border border-outline-variant/20 bg-surface-container-lowest p-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-on-surface truncate">{item.label}</div>
                  <div className="text-[11px] text-outline truncate">{item.desc}</div>
                </div>
                <button
                  type="button"
                  onClick={() => patchSettings({ [item.key]: !on } as Partial<AutomationSettings>, `${item.label} ${!on ? 'enabled' : 'disabled'}.`)}
                  className={`shrink-0 rounded-full px-3 py-1 font-code text-[11px] font-bold transition cursor-pointer ${
                    on ? 'bg-tertiary text-black' : 'bg-surface-container-high text-on-surface-variant'
                  }`}
                >
                  {on ? 'ON' : 'OFF'}
                </button>
              </div>
            );
          })}

          <div className="flex items-center justify-between gap-2 rounded-xl border border-outline-variant/20 bg-surface-container-lowest p-3">
            <div>
              <div className="text-xs font-semibold text-on-surface">Default Privacy</div>
              <div className="text-[11px] text-outline">YouTube upload visibility</div>
            </div>
            <select
              value={settings.default_privacy || 'public'}
              onChange={(e) => patchSettings({ default_privacy: e.target.value as PrivacyStatus }, 'Default privacy updated.')}
              aria-label="Default privacy status"
              className="rounded-lg border border-outline-variant/25 bg-surface-container px-2.5 py-1 text-xs text-on-surface"
            >
              <option value="public">Public</option>
              <option value="unlisted">Unlisted</option>
              <option value="private">Private</option>
            </select>
          </div>
        </div>
      </div>

      {/* API Keys & Worker Setup Guide */}
      <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-primary" />
          <h2 className="font-headline text-sm font-semibold text-on-surface">API &amp; Worker Configuration</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          {[
            { name: 'Groq Whisper & SEO', env: 'GROQ_API_KEY', ok: Boolean(health?.groq_configured) },
            { name: 'Anthropic Claude AI', env: 'ANTHROPIC_API_KEY', ok: Boolean(health?.anthropic_configured) },
            { name: 'YouTube OAuth 2.0', env: 'GOOGLE_CLIENT_ID / SECRET', ok: Boolean(health?.youtube_oauth_configured) },
            { name: 'Queue Mode', env: health?.redis_mode ? 'REDIS_URL (Celery)' : 'Local Worker Threads', ok: Boolean(health) },
          ].map((k) => (
            <div key={k.name} className="rounded-xl border border-outline-variant/20 bg-surface-container-lowest p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-on-surface">{k.name}</span>
                <span className={`font-code text-[10px] font-bold ${k.ok ? 'text-tertiary' : 'text-amber-300'}`}>
                  {k.ok ? 'READY' : 'SET .ENV'}
                </span>
              </div>
              <div className="font-code text-[10px] text-outline">{k.env}</div>
            </div>
          ))}
        </div>
        <p className="text-[11px] text-outline">
          Required setup in <code className="font-code">shortsflow/.env</code>: set <code className="font-code">GROQ_API_KEY</code> (fast transcription &amp; titles), optional <code className="font-code">ANTHROPIC_API_KEY</code> (Claude highlight selection), and <code className="font-code">GOOGLE_CLIENT_ID</code> / <code className="font-code">GOOGLE_CLIENT_SECRET</code> (YouTube Data API v3 uploads).
        </p>
      </div>

      {notice && (
        <div className="rounded-xl border border-tertiary/30 bg-tertiary/10 px-4 py-2.5 text-xs text-tertiary">
          {notice}
        </div>
      )}

      {/* Autopilot Ingestion History */}
      <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 space-y-3">
        <h2 className="font-headline text-sm font-semibold text-on-surface">
          Autopilot Queue History ({runs.length})
        </h2>
        {runs.length === 0 ? (
          <p className="text-xs text-outline">
            No files ingested from watched folder yet. Drop a video into <code className="font-code">{settings.watch_dir}</code> and click Scan Folder Now.
          </p>
        ) : (
          <div className="divide-y divide-outline-variant/15">
            {runs.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                <div>
                  <div className="font-semibold text-on-surface">{r.filename}</div>
                  <div className="font-code text-[11px] text-outline">{r.file_path}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-surface-container px-2.5 py-0.5 font-code text-[10px] text-primary">
                    {r.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenJob(r.job_id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-primary-container/25 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary-container hover:text-white cursor-pointer"
                  >
                    <Play className="h-3 w-3" /> Open
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
