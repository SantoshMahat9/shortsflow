import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckCircle2, Link2, Loader2, Send, Unlink } from 'lucide-react';
import {
  disconnectYouTube,
  getAutomationSettings,
  getYouTubeAuthUrl,
  getYouTubeStatus,
  listScheduledClips,
  scheduleOrPublishClip,
  updateAutomationSettings,
} from '../api';
import type { AutomationSettings, ClipRecord, YouTubeStatus } from '../types';
import { localDateKey } from '../utils/localTime';

export const CalendarView: React.FC = () => {
  const [ytStatus, setYtStatus] = useState<YouTubeStatus | null>(null);
  const [settings, setSettings] = useState<AutomationSettings | null>(null);
  const [scheduled, setScheduled] = useState<ClipRecord[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadAll = async () => {
    try {
      const [yt, cfg, clips] = await Promise.all([
        getYouTubeStatus(),
        getAutomationSettings(),
        listScheduledClips(),
      ]);
      setYtStatus(yt);
      setSettings(cfg);
      setScheduled(clips);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not reach the ShortsFlow API');
    }
  };

  useEffect(() => {
    loadAll();
    const onMsg = (e: MessageEvent) => {
      if (e.data === 'yt-connected') loadAll();
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const handleConnectYouTube = async () => {
    setMsg(null);
    try {
      const url = await getYouTubeAuthUrl();
      window.open(url, 'yt-oauth', 'width=560,height=680');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Configure GOOGLE_CLIENT_ID & SECRET in .env');
    }
  };

  const handleDailyLimitChange = async (limit: number) => {
    try {
      const updated = await updateAutomationSettings({ daily_post_limit: limit });
      setSettings(updated);
      setMsg(`Daily YouTube posting limit saved: ${limit} Shorts/day`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not save the daily limit');
    }
  };

  const handlePublishNow = async (clipId: string) => {
    setBusyId(clipId);
    setMsg(null);
    try {
      await scheduleOrPublishClip(clipId, 'now');
      await loadAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Publish failed');
    } finally {
      setBusyId(null);
    }
  };

  // Group scheduled clips into next 7 days
  const days = useMemo(() => {
    const out: { iso: string; label: string; items: ClipRecord[] }[] = [];
    const now = new Date();
    for (let i = 0; i < 7; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      // Compare calendar days in the viewer's time zone (the UTC date of scheduled_at can be a day off).
      const iso = localDateKey(d);
      const label = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      const items = scheduled.filter((c) => c.scheduled_at && localDateKey(new Date(c.scheduled_at)) === iso);
      out.push({ iso, label, items });
    }
    return out;
  }, [scheduled]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-2xl font-bold text-on-surface">YouTube Shorts Schedule</h1>
          <p className="text-xs text-on-surface-variant">
            Connect YouTube Data API v3 OAuth, enforce your daily posting limit, and manage scheduled Shorts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {ytStatus?.connected ? (
            <div className="flex items-center gap-2 rounded-xl border border-tertiary/35 bg-tertiary/10 px-3.5 py-2 text-xs text-tertiary">
              <CheckCircle2 className="h-4 w-4" />
              <span>{ytStatus.channel_title}</span>
              <button
                type="button"
                onClick={async () => {
                  await disconnectYouTube();
                  loadAll();
                }}
                className="ml-2 text-outline hover:text-red-300 cursor-pointer"
                title="Disconnect YouTube"
              >
                <Unlink className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleConnectYouTube}
              className="inline-flex items-center gap-2 rounded-xl bg-primary-container px-4 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5" />
              Connect YouTube OAuth
            </button>
          )}
        </div>
      </div>

      {/* Daily Limit Setting Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-outline-variant/25 bg-surface-container-low p-4">
        <div className="space-y-0.5">
          <div className="text-sm font-semibold text-on-surface">Daily Posting Limit</div>
          <div className="text-xs text-outline">
            Prevents over-posting by capping scheduled &amp; auto-queued YouTube Shorts per day.
          </div>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={settings?.daily_post_limit ?? 3}
            onChange={(e) => handleDailyLimitChange(Number(e.target.value))}
            className="rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 font-code text-xs text-on-surface"
          >
            {[1, 2, 3, 4, 5, 8, 10].map((n) => (
              <option key={n} value={n}>
                {n} Shorts / day
              </option>
            ))}
          </select>
        </div>
      </div>

      {msg && (
        <div className="rounded-xl border border-primary/30 bg-primary-container/10 px-4 py-2.5 text-xs text-primary">
          {msg}
        </div>
      )}

      {/* 7-Day Calendar Grid */}
      <div className="grid gap-3 md:grid-cols-7">
        {days.map((d) => (
          <div
            key={d.iso}
            className="flex min-h-[200px] flex-col rounded-2xl border border-outline-variant/25 bg-surface-container-low p-3 space-y-2"
          >
            <div className="flex items-center justify-between border-b border-outline-variant/20 pb-2">
              <span className="text-xs font-semibold text-on-surface">{d.label}</span>
              <span className="font-code text-[10px] text-outline">
                {d.items.length}/{settings?.daily_post_limit ?? 3}
              </span>
            </div>
            {d.items.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-[11px] text-outline/60">
                Open slot
              </div>
            ) : (
              <div className="space-y-2">
                {d.items.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-xl border border-outline-variant/25 bg-surface-container p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between font-code text-[10px]">
                      <span
                        title={c.publish_error || undefined}
                        className={c.publish_status === 'PUBLISHED' ? 'text-tertiary' : c.publish_status === 'FAILED' ? 'text-red-400' : 'text-primary'}
                      >
                        {c.publish_status}
                      </span>
                      <span className="text-outline">
                        {c.scheduled_at ? new Date(c.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-on-surface line-clamp-2">{c.title}</p>
                    {c.publish_status !== 'PUBLISHED' && (
                      <button
                        type="button"
                        disabled={busyId === c.id}
                        onClick={() => handlePublishNow(c.id)}
                        className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-primary-container/30 py-1 text-[10px] font-semibold text-primary hover:bg-primary-container hover:text-white cursor-pointer"
                      >
                        {busyId === c.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                        Publish Now
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Full Scheduled List */}
      <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 space-y-3">
        <h2 className="flex items-center gap-2 font-headline text-sm font-semibold text-on-surface">
          <CalendarDays className="h-4 w-4 text-primary" />
          All Scheduled &amp; Published Shorts ({scheduled.length})
        </h2>
        {scheduled.length === 0 ? (
          <p className="text-xs text-outline">
            No clips scheduled yet. Open any Clip Studio card and click &ldquo;Schedule / Upload to YouTube&rdquo;.
          </p>
        ) : (
          <div className="divide-y divide-outline-variant/15">
            {scheduled.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                <div>
                  <div className="font-semibold text-on-surface">{c.title}</div>
                  <div className="font-code text-[11px] text-outline">
                    {c.scheduled_at ? new Date(c.scheduled_at).toLocaleString() : 'Immediate'}
                    {c.youtube_video_id ? ` · YT ID: ${c.youtube_video_id}` : ''}
                  </div>
                  {c.publish_error && (
                    <div className="mt-0.5 text-[11px] text-red-300">Upload problem: {c.publish_error}</div>
                  )}
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-code text-[10px] font-semibold ${
                    c.publish_status === 'PUBLISHED'
                      ? 'bg-tertiary/15 text-tertiary'
                      : c.publish_status === 'FAILED'
                        ? 'bg-red-500/15 text-red-300'
                        : 'bg-primary-container/25 text-primary'
                  }`}
                >
                  {c.publish_status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
