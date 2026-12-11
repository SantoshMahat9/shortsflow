import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Unlink,
  X,
  Youtube,
} from 'lucide-react';
import {
  autoScheduleClips,
  disconnectYouTube,
  getAutomationSettings,
  getYouTubeAuthUrl,
  getYouTubeStatus,
  listScheduledClips,
  rescheduleClip,
  retryClipUpload,
  scheduleOrPublishClip,
  updateAutomationSettings,
  verifyYouTubeConnection,
} from '../api';
import type { AutomationSettings, ClipRecord, PrivacyStatus, YouTubeStatus } from '../types';
import { localDateKey, toLocalInputValue } from '../utils/localTime';

const WEEKDAYS = [
  { id: 0, label: 'Mon' },
  { id: 1, label: 'Tue' },
  { id: 2, label: 'Wed' },
  { id: 3, label: 'Thu' },
  { id: 4, label: 'Fri' },
  { id: 5, label: 'Sat' },
  { id: 6, label: 'Sun' },
];

export const CalendarView: React.FC = () => {
  const [ytStatus, setYtStatus] = useState<YouTubeStatus | null>(null);
  const [settings, setSettings] = useState<AutomationSettings | null>(null);
  const [scheduled, setScheduled] = useState<ClipRecord[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [autoScheduling, setAutoScheduling] = useState(false);
  const [newSlot, setNewSlot] = useState('12:00');
  const [startDate, setStartDate] = useState('');
  const [editingClipId, setEditingClipId] = useState<string | null>(null);
  const [draftDateTime, setDraftDateTime] = useState('');
  const [draftPrivacy, setDraftPrivacy] = useState<PrivacyStatus>('public');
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

  const handleVerifyChannel = async () => {
    setVerifying(true);
    setMsg(null);
    try {
      const yt = await verifyYouTubeConnection();
      setYtStatus(yt);
      setMsg(yt.token_valid ? 'YouTube token valid — channel profile refreshed.' : 'Token expired or invalid. Reconnect YouTube.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not verify token');
    } finally {
      setVerifying(false);
    }
  };

  const patchCfg = async (patch: Partial<AutomationSettings>, successMsg: string) => {
    try {
      const updated = await updateAutomationSettings(patch);
      setSettings(updated);
      setMsg(successMsg);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not update schedule settings');
    }
  };

  const handleAutoScheduleAll = async () => {
    setAutoScheduling(true);
    setMsg(null);
    try {
      const added = await autoScheduleClips({
        start_date: startDate || undefined,
        privacy_status: settings?.default_privacy || 'public',
      });
      await loadAll();
      setMsg(
        added.length > 0
          ? `Auto-scheduled ${added.length} ready Short(s) across your configured time slots.`
          : 'No unscheduled Ready/Approved Shorts available right now.'
      );
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Auto-schedule failed');
    } finally {
      setAutoScheduling(false);
    }
  };

  const handlePublishNow = async (clipId: string) => {
    setBusyId(clipId);
    setMsg(null);
    try {
      await scheduleOrPublishClip(clipId, 'now', undefined, settings?.default_privacy || 'public');
      await loadAll();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Publish failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryUpload = async (clipId: string) => {
    setBusyId(clipId);
    setMsg(null);
    try {
      await retryClipUpload(clipId);
      await loadAll();
      setMsg('Upload retry succeeded.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Upload retry failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveReschedule = async (clipId: string) => {
    if (!draftDateTime) return;
    setBusyId(clipId);
    setMsg(null);
    try {
      const iso = new Date(draftDateTime).toISOString();
      await rescheduleClip(clipId, iso, draftPrivacy);
      setEditingClipId(null);
      await loadAll();
      setMsg('Schedule updated.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not reschedule clip');
    } finally {
      setBusyId(null);
    }
  };

  const days = useMemo(() => {
    const out: { iso: string; label: string; items: ClipRecord[] }[] = [];
    const now = new Date();
    for (let i = 0; i < 7; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      const iso = localDateKey(d);
      const label = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      const items = scheduled.filter((c) => c.scheduled_at && localDateKey(new Date(c.scheduled_at)) === iso);
      out.push({ iso, label, items });
    }
    return out;
  }, [scheduled]);

  const timeSlots = settings?.daily_time_slots ?? ['10:00', '16:00', '20:00'];
  const preferredDays = settings?.preferred_days ?? [0, 1, 2, 3, 4, 5, 6];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-2xl font-bold text-on-surface">YouTube Schedule &amp; Upload Engine</h1>
          <p className="text-xs text-on-surface-variant">
            Manage your connected YouTube channel, daily multi-slot queue, preferred days, and upload history.
          </p>
        </div>

        <button
          type="button"
          disabled={autoScheduling}
          onClick={handleAutoScheduleAll}
          className="inline-flex items-center gap-2 rounded-xl bg-primary-container px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
        >
          {autoScheduling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          Auto-Schedule Ready Shorts
        </button>
      </div>

      {/* Connected YouTube Channel Card */}
      <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          {ytStatus?.channel_avatar ? (
            <img
              src={ytStatus.channel_avatar}
              alt={ytStatus.channel_title || 'YouTube'}
              className="h-12 w-12 rounded-full object-cover ring-2 ring-tertiary/50"
            />
          ) : (
            <div className="h-12 w-12 rounded-full bg-red-500/15 text-red-400 flex items-center justify-center">
              <Youtube className="h-6 w-6" />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-headline text-sm font-bold text-on-surface truncate">
                {ytStatus?.connected ? ytStatus.channel_title : 'YouTube Channel Not Connected'}
              </span>
              {ytStatus?.connected && (
                <span
                  className={`rounded-full px-2 py-0.5 font-code text-[10px] font-semibold ${
                    ytStatus.token_valid !== false ? 'bg-tertiary/20 text-tertiary' : 'bg-red-500/20 text-red-300'
                  }`}
                >
                  {ytStatus.token_valid !== false ? 'VALID' : 'EXPIRED'}
                </span>
              )}
            </div>
            <div className="font-code text-[11px] text-outline truncate">
              {ytStatus?.connected
                ? [
                    ytStatus.channel_handle,
                    ytStatus.subscriber_count !== null && ytStatus.subscriber_count !== undefined
                      ? `${ytStatus.subscriber_count.toLocaleString()} subscribers`
                      : null,
                    ytStatus.video_count !== null && ytStatus.video_count !== undefined
                      ? `${ytStatus.video_count.toLocaleString()} videos`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Authenticated with YouTube Data API v3'
                : 'Connect Google OAuth 2.0 to enable direct resumable & scheduled YouTube uploads.'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ytStatus?.connected ? (
            <>
              <button
                type="button"
                onClick={handleVerifyChannel}
                disabled={verifying}
                className="inline-flex items-center gap-1.5 rounded-xl bg-surface-container px-3 py-2 text-xs font-semibold text-on-surface hover:bg-surface-container-high cursor-pointer"
              >
                {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 text-tertiary" />}
                Check Permissions
              </button>
              <button
                type="button"
                onClick={handleConnectYouTube}
                className="inline-flex items-center gap-1.5 rounded-xl bg-surface-container px-3 py-2 text-xs font-semibold text-on-surface hover:bg-surface-container-high cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5 text-primary" />
                Reconnect
              </button>
              <button
                type="button"
                onClick={async () => {
                  await disconnectYouTube();
                  loadAll();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20 cursor-pointer"
              >
                <Unlink className="h-3.5 w-3.5" />
                Disconnect
              </button>
            </>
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

      {/* Smart Multi-Slot Scheduling Rules */}
      <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="text-[11px] font-semibold uppercase text-outline block mb-1">
              Shorts Per Day
            </label>
            <select
              value={settings?.daily_post_limit ?? 3}
              onChange={(e) => void patchCfg({ daily_post_limit: Number(e.target.value) }, `Daily limit updated to ${e.target.value}/day`)}
              className="w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 font-code text-xs text-on-surface"
            >
              {[1, 2, 3, 4, 5, 8, 10].map((n) => (
                <option key={n} value={n}>
                  {n} Shorts / day
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-semibold uppercase text-outline block mb-1">
              Default Privacy
            </label>
            <select
              value={settings?.default_privacy || 'public'}
              onChange={(e) => void patchCfg({ default_privacy: e.target.value as PrivacyStatus }, 'Default privacy updated.')}
              className="w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 text-xs text-on-surface"
            >
              <option value="public">Public (via publishAt)</option>
              <option value="unlisted">Unlisted</option>
              <option value="private">Private</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] font-semibold uppercase text-outline block mb-1">
              Auto-Schedule Start Date
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-2 font-code text-xs text-on-surface"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold uppercase text-outline block mb-1">
              Active Timezone
            </label>
            <div className="rounded-xl border border-outline-variant/20 bg-surface-container-lowest px-3 py-2 font-code text-xs text-primary truncate">
              {settings?.timezone || 'UTC'}
            </div>
          </div>
        </div>

        {/* Daily Upload Times & Preferred Days */}
        <div className="grid gap-4 md:grid-cols-2 pt-2 border-t border-outline-variant/20">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-on-surface flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-primary" />
              Daily Upload Time Slots (no overlap)
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {timeSlots.map((slot) => (
                <span
                  key={slot}
                  className="inline-flex items-center gap-1 rounded-lg bg-surface-container px-2.5 py-1 font-code text-xs text-on-surface"
                >
                  {slot}
                  {timeSlots.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        void patchCfg(
                          { daily_time_slots: timeSlots.filter((s) => s !== slot) },
                          `Removed time slot ${slot}`
                        )
                      }
                      aria-label={`Remove ${slot}`}
                      className="text-outline hover:text-red-300 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </span>
              ))}
              <div className="inline-flex items-center gap-1">
                <input
                  type="time"
                  value={newSlot}
                  onChange={(e) => setNewSlot(e.target.value)}
                  className="rounded-lg border border-outline-variant/30 bg-surface-container-lowest px-2 py-1 font-code text-xs text-on-surface"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (newSlot && !timeSlots.includes(newSlot)) {
                      void patchCfg(
                        { daily_time_slots: [...timeSlots, newSlot].sort() },
                        `Added daily time slot ${newSlot}`
                      );
                    }
                  }}
                  className="rounded-lg bg-primary-container/25 p-1.5 text-primary hover:bg-primary-container hover:text-white cursor-pointer"
                  title="Add daily time slot"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-on-surface">Preferred Publishing Days</div>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((d) => {
                const active = preferredDays.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      const next = active
                        ? preferredDays.filter((x) => x !== d.id)
                        : [...preferredDays, d.id].sort();
                      if (next.length > 0) {
                        void patchCfg({ preferred_days: next }, 'Preferred publishing days saved.');
                      }
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer ${
                      active
                        ? 'bg-primary-container text-white'
                        : 'bg-surface-container text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>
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
            className="flex min-h-[210px] flex-col rounded-2xl border border-outline-variant/25 bg-surface-container-low p-3 space-y-2"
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
                        className={
                          c.publish_status === 'PUBLISHED'
                            ? 'text-tertiary'
                            : c.publish_status === 'FAILED'
                              ? 'text-red-400'
                              : 'text-primary'
                        }
                      >
                        {c.publish_status}
                      </span>
                      <span className="text-outline">
                        {c.scheduled_at
                          ? new Date(c.scheduled_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : ''}
                      </span>
                    </div>
                    <p className="text-[11px] font-medium text-on-surface line-clamp-2">{c.title}</p>
                    {c.publish_status !== 'PUBLISHED' && (
                      <div className="flex gap-1">
                        <button
                          type="button"
                          disabled={busyId === c.id}
                          onClick={() =>
                            c.publish_status === 'FAILED' ? handleRetryUpload(c.id) : handlePublishNow(c.id)
                          }
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-primary-container/30 py-1 text-[10px] font-semibold text-primary hover:bg-primary-container hover:text-white cursor-pointer"
                        >
                          {busyId === c.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                          {c.publish_status === 'FAILED' ? 'Retry' : 'Publish'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingClipId(c.id);
                            setDraftDateTime(c.scheduled_at ? toLocalInputValue(new Date(c.scheduled_at)) : '');
                            setDraftPrivacy(c.privacy_status || 'public');
                          }}
                          className="rounded-lg bg-surface-container-high px-2 py-1 text-[10px] text-on-surface-variant hover:text-on-surface cursor-pointer"
                        >
                          Edit
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Reschedule Editor Drawer */}
      {editingClipId && (
        <div className="rounded-2xl border border-primary/40 bg-surface-container p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-semibold text-on-surface">Reschedule &amp; Privacy</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="datetime-local"
              value={draftDateTime}
              onChange={(e) => setDraftDateTime(e.target.value)}
              className="rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-1.5 font-code text-xs text-on-surface"
            />
            <select
              value={draftPrivacy}
              onChange={(e) => setDraftPrivacy(e.target.value as PrivacyStatus)}
              className="rounded-xl border border-outline-variant/30 bg-surface-container-lowest px-3 py-1.5 text-xs text-on-surface"
            >
              <option value="public">Public</option>
              <option value="unlisted">Unlisted</option>
              <option value="private">Private</option>
            </select>
            <button
              type="button"
              disabled={busyId === editingClipId}
              onClick={() => void handleSaveReschedule(editingClipId)}
              className="rounded-xl bg-primary-container px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
            >
              Save Time
            </button>
            <button
              type="button"
              onClick={() => setEditingClipId(null)}
              className="rounded-xl border border-outline-variant/30 px-3 py-1.5 text-xs text-on-surface-variant cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Upload History & Scheduled List */}
      <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 space-y-3">
        <h2 className="flex items-center gap-2 font-headline text-sm font-semibold text-on-surface">
          <CalendarDays className="h-4 w-4 text-primary" />
          Upload History &amp; Scheduled Queue ({scheduled.length})
        </h2>
        {scheduled.length === 0 ? (
          <p className="text-xs text-outline">
            No clips scheduled or uploaded yet. Queue Shorts from Clip Studio or click &ldquo;Auto-Schedule Ready Shorts&rdquo;.
          </p>
        ) : (
          <div className="divide-y divide-outline-variant/15">
            {scheduled.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-on-surface">{c.title}</div>
                  <div className="font-code text-[11px] text-outline">
                    {c.scheduled_at ? new Date(c.scheduled_at).toLocaleString() : 'Immediate'} ·{' '}
                    <span className="uppercase">{c.privacy_status || 'public'}</span>
                    {c.youtube_video_id ? ` · YT ID: ${c.youtube_video_id}` : ''}
                  </div>
                  {c.publish_error && (
                    <div className="mt-0.5 text-[11px] text-red-300">Upload problem: {c.publish_error}</div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {c.youtube_video_id && (
                    <a
                      href={`https://youtube.com/shorts/${c.youtube_video_id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-surface-container px-2.5 py-1 text-[11px] text-tertiary hover:underline"
                    >
                      Watch <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {c.publish_status === 'FAILED' && (
                    <button
                      type="button"
                      disabled={busyId === c.id}
                      onClick={() => void handleRetryUpload(c.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-red-500/20 px-2.5 py-1 text-[11px] font-semibold text-red-200 hover:bg-red-500/30 cursor-pointer"
                    >
                      <Send className="h-3 w-3" /> Retry Upload
                    </button>
                  )}
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-code text-[10px] font-semibold ${
                      c.publish_status === 'PUBLISHED'
                        ? 'bg-tertiary/15 text-tertiary'
                        : c.publish_status === 'FAILED'
                          ? 'bg-red-500/15 text-red-300'
                          : 'bg-primary-container/25 text-primary'
                    }`}
                  >
                    {c.publish_status === 'PUBLISHED' && <CheckCircle2 className="h-3 w-3" />}
                    {c.publish_status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
