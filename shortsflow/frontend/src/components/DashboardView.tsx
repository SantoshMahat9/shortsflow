import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarDays,
  CheckCheck,
  CheckCircle2,
  ExternalLink,
  Film,
  Link2,
  Loader2,
  RefreshCw,
  Rocket,
  Send,
  Sparkles,
  Unlink,
  Upload,
  Youtube,
} from 'lucide-react';
import {
  disconnectYouTube,
  getDashboardSummary,
  getYouTubeAuthUrl,
  markAllNotificationsRead,
  retryClipUpload,
  verifyYouTubeConnection,
} from '../api';
import type { DashboardSummary, NavTab } from '../types';

interface DashboardViewProps {
  onNavigate: (tab: NavTab) => void;
  onStartUrlAutomation: (url: string) => void;
  onOpenJob: (jobId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigate,
  onStartUrlAutomation,
  onOpenJob,
}) => {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [quickUrl, setQuickUrl] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [busyClipId, setBusyClipId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    try {
      const data = await getDashboardSummary();
      setSummary(data);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const onMsg = (e: MessageEvent) => {
      if (e.data === 'yt-connected') load();
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const handleConnect = async () => {
    setNotice(null);
    try {
      const url = await getYouTubeAuthUrl();
      window.open(url, 'yt-oauth', 'width=560,height=680');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Configure GOOGLE_CLIENT_ID & SECRET in .env');
    }
  };

  const handleVerify = async () => {
    setVerifying(true);
    try {
      const yt = await verifyYouTubeConnection();
      setSummary((prev) => (prev ? { ...prev, youtube: yt } : prev));
      setNotice(yt.token_valid ? 'YouTube OAuth token verified and channel stats refreshed.' : 'YouTube token expired or revoked. Please reconnect.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setVerifying(false);
    }
  };

  const handleRetryUpload = async (clipId: string) => {
    setBusyClipId(clipId);
    setNotice(null);
    try {
      await retryClipUpload(clipId);
      await load();
      setNotice('Clip uploaded / re-queued successfully.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Upload retry failed');
    } finally {
      setBusyClipId(null);
    }
  };

  const handleQuickLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickUrl.trim()) return;
    onStartUrlAutomation(quickUrl.trim());
  };

  if (loading && !summary) {
    return <div className="h-56 rounded-2xl bg-surface-container-low animate-pulse" />;
  }

  const yt = summary?.youtube;
  const stats = summary?.stats;

  return (
    <div className="space-y-6">
      {/* Top Hero / Quick URL Automation Launcher */}
      <div className="rounded-2xl border border-primary/25 bg-surface-container-low p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-headline text-2xl font-bold text-on-surface">
              YouTube Shorts Automation Hub
            </h1>
            <p className="text-xs text-on-surface-variant">
              One video URL to AI analysis, vertical 9:16 Shorts, SEO titles &amp; descriptions, YouTube upload, and smart scheduling.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('autopilot')}
              className="rounded-xl border border-outline-variant/30 bg-surface-container px-3.5 py-2 text-xs font-semibold text-on-surface hover:bg-surface-container-high cursor-pointer"
            >
              Automation Settings
            </button>
            <button
              type="button"
              onClick={() => onNavigate('create')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Create Shorts
            </button>
          </div>
        </div>

        <form onSubmit={handleQuickLaunch} className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-outline" />
            <input
              type="url"
              value={quickUrl}
              onChange={(e) => setQuickUrl(e.target.value)}
              placeholder="Paste your authorized video URL (https://...) and launch full automation..."
              className="w-full rounded-xl border border-outline-variant/30 bg-surface-container-lowest py-3 pl-10 pr-4 text-sm text-on-surface placeholder:text-outline focus:border-primary focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary-container px-5 py-3 text-xs font-semibold text-white hover:brightness-110 cursor-pointer whitespace-nowrap"
          >
            <Rocket className="h-4 w-4" />
            Configure &amp; Start Automation
          </button>
        </form>
      </div>

      {notice && (
        <div className="rounded-xl border border-primary/30 bg-primary-container/10 px-4 py-2.5 text-xs text-primary">
          {notice}
        </div>
      )}

      {/* Connected YouTube Channel + KPI Grid */}
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Connected Channel Card */}
        <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {yt?.channel_avatar ? (
                <img
                  src={yt.channel_avatar}
                  alt={yt.channel_title || 'YouTube'}
                  className="h-12 w-12 rounded-full object-cover ring-2 ring-primary/40 shrink-0"
                />
              ) : (
                <div className="h-12 w-12 rounded-full bg-red-500/15 text-red-400 flex items-center justify-center shrink-0">
                  <Youtube className="h-6 w-6" />
                </div>
              )}
              <div className="min-w-0">
                <div className="font-headline text-sm font-bold text-on-surface truncate">
                  {yt?.connected ? yt.channel_title : 'YouTube Not Connected'}
                </div>
                <div className="font-code text-[11px] text-outline truncate">
                  {yt?.connected
                    ? `${yt.channel_handle || yt.channel_id || 'Channel connected'}`
                    : yt?.oauth_configured
                      ? 'OAuth ready — click Connect below'
                      : 'Add GOOGLE_CLIENT_ID & SECRET in .env'}
                </div>
              </div>
            </div>

            {yt?.connected && (
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 font-code text-[10px] font-semibold ${
                  yt.token_valid !== false ? 'bg-tertiary/20 text-tertiary' : 'bg-red-500/20 text-red-300'
                }`}
              >
                {yt.token_valid !== false ? 'TOKEN VALID' : 'EXPIRED'}
              </span>
            )}
          </div>

          {yt?.connected && (
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-surface-container-lowest p-3 border border-outline-variant/20 text-xs">
              <div>
                <div className="text-[10px] uppercase text-outline">Subscribers</div>
                <div className="font-code font-bold text-on-surface">
                  {yt.subscriber_count !== null && yt.subscriber_count !== undefined
                    ? yt.subscriber_count.toLocaleString()
                    : 'Hidden / N/A'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-outline">Channel Videos</div>
                <div className="font-code font-bold text-on-surface">
                  {yt.video_count !== null && yt.video_count !== undefined
                    ? yt.video_count.toLocaleString()
                    : '—'}
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {yt?.connected ? (
              <>
                <button
                  type="button"
                  onClick={handleVerify}
                  disabled={verifying}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-surface-container px-3 py-1.5 text-xs font-semibold text-on-surface hover:bg-surface-container-high cursor-pointer"
                >
                  {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 text-tertiary" />}
                  Verify Token
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await disconnectYouTube();
                    load();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/20 cursor-pointer"
                >
                  <Unlink className="h-3.5 w-3.5" />
                  Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleConnect}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-primary-container px-4 py-2 text-xs font-semibold text-white hover:brightness-110 cursor-pointer"
              >
                <Link2 className="h-3.5 w-3.5" />
                Connect YouTube Channel
              </button>
            )}
          </div>
        </div>

        {/* 5 KPI Cards */}
        <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-3">
          {[
            { label: 'Videos Processed', value: stats?.total_jobs ?? 0, sub: `${stats?.processing_jobs ?? 0} running`, accent: 'text-on-surface' },
            { label: 'Shorts Generated', value: stats?.total_clips ?? 0, sub: `${stats?.ready_clips ?? 0} ready`, accent: 'text-primary' },
            { label: 'Scheduled Shorts', value: stats?.scheduled_clips ?? 0, sub: 'Queued in calendar', accent: 'text-primary' },
            { label: 'Published Shorts', value: stats?.published_clips ?? 0, sub: 'Live on YouTube', accent: 'text-tertiary' },
            { label: 'Failed Uploads', value: stats?.failed_uploads ?? 0, sub: 'Retryable below', accent: (stats?.failed_uploads ?? 0) > 0 ? 'text-red-400' : 'text-on-surface' },
            { label: 'Unread Alerts', value: stats?.unread_notifications ?? 0, sub: 'Automation log', accent: 'text-amber-300' },
          ].map((card) => (
            <div
              key={card.label}
              className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-4 flex flex-col justify-between"
            >
              <span className="text-[11px] uppercase tracking-wider text-outline">{card.label}</span>
              <span className={`font-code text-2xl font-bold mt-1 ${card.accent}`}>{card.value}</span>
              <span className="text-[11px] text-on-surface-variant mt-1">{card.sub}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Upcoming Schedule + Upload History + Notifications */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Upcoming & Upload History */}
        <div className="lg:col-span-7 space-y-5">
          <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-headline text-sm font-semibold text-on-surface">
                <CalendarDays className="h-4 w-4 text-primary" />
                Upcoming Publishing Schedule
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="text-xs font-semibold text-primary hover:underline cursor-pointer"
              >
                Open Calendar
              </button>
            </div>
            {(summary?.upcoming || []).length === 0 ? (
              <p className="text-xs text-outline">
                No upcoming scheduled Shorts yet. Enable Auto-Schedule or queue clips from Clip Studio.
              </p>
            ) : (
              <div className="divide-y divide-outline-variant/20">
                {summary!.upcoming.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-on-surface truncate">{c.title}</div>
                      <div className="font-code text-[11px] text-outline">
                        {c.scheduled_at ? new Date(c.scheduled_at).toLocaleString() : '—'} ·{' '}
                        <span className="uppercase">{c.privacy_status || 'public'}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenJob(c.job_id)}
                      className="rounded-lg bg-surface-container px-2.5 py-1 text-[11px] text-on-surface-variant hover:text-on-surface cursor-pointer shrink-0"
                    >
                      Open Job
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 space-y-3">
            <h2 className="flex items-center gap-2 font-headline text-sm font-semibold text-on-surface">
              <Upload className="h-4 w-4 text-tertiary" />
              Upload History &amp; Failures
            </h2>
            {(summary?.history || []).length === 0 ? (
              <p className="text-xs text-outline">No YouTube uploads or failures recorded yet.</p>
            ) : (
              <div className="divide-y divide-outline-variant/20">
                {summary!.history.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-2 py-0.5 font-code text-[10px] font-semibold ${
                            c.publish_status === 'PUBLISHED'
                              ? 'bg-tertiary/20 text-tertiary'
                              : c.publish_status === 'FAILED'
                                ? 'bg-red-500/20 text-red-300'
                                : 'bg-primary-container/25 text-primary'
                          }`}
                        >
                          {c.publish_status}
                        </span>
                        <span className="font-medium text-on-surface truncate">{c.title}</span>
                      </div>
                      {c.publish_error && (
                        <p className="text-[11px] text-red-300 mt-0.5 line-clamp-1">{c.publish_error}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {c.youtube_video_id && (
                        <a
                          href={`https://youtube.com/shorts/${c.youtube_video_id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-surface-container px-2.5 py-1 text-[11px] text-tertiary hover:underline"
                        >
                          YouTube <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {c.publish_status === 'FAILED' && (
                        <button
                          type="button"
                          disabled={busyClipId === c.id}
                          onClick={() => handleRetryUpload(c.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-red-500/20 px-2.5 py-1 text-[11px] font-semibold text-red-200 hover:bg-red-500/30 cursor-pointer"
                        >
                          {busyClipId === c.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Notifications & Automation Activity Log */}
        <div className="lg:col-span-5 rounded-2xl border border-outline-variant/25 bg-surface-container-low p-5 space-y-3 h-fit">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-headline text-sm font-semibold text-on-surface">
              <Bell className="h-4 w-4 text-amber-300" />
              Notifications &amp; Processing Log
            </h2>
            {(stats?.unread_notifications ?? 0) > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await markAllNotificationsRead();
                  load();
                }}
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" /> Mark all read
              </button>
            )}
          </div>
          {(summary?.notifications || []).length === 0 ? (
            <p className="text-xs text-outline">
              Events appear here when jobs finish, Shorts auto-schedule, or YouTube uploads complete.
            </p>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
              {summary!.notifications.map((n) => (
                <div
                  key={n.id}
                  className={`rounded-xl border p-3 text-xs space-y-1 ${
                    n.read
                      ? 'border-outline-variant/20 bg-surface-container-lowest/60 opacity-80'
                      : 'border-primary/35 bg-surface-container'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-on-surface">
                      {n.kind === 'error' ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-red-400" />
                      ) : n.kind === 'success' ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-tertiary" />
                      ) : (
                        <Film className="h-3.5 w-3.5 text-primary" />
                      )}
                      {n.title}
                    </span>
                    <span className="font-code text-[10px] text-outline">
                      {new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-[11px] text-on-surface-variant">{n.message}</p>
                  {n.job_id && (
                    <button
                      type="button"
                      onClick={() => onOpenJob(n.job_id!)}
                      className="text-[11px] font-semibold text-primary hover:underline cursor-pointer"
                    >
                      View Project
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
