import type {
  AutomationSettings,
  AutopilotRun,
  CaptionTemplateId,
  ClipLengthPreset,
  ClipRecord,
  DashboardSummary,
  HealthInfo,
  JobRecord,
  MomentSearchResponse,
  PrivacyStatus,
  ProbeUrlResult,
  SeoSuggestions,
  SubtitleMode,
  YouTubeStatus,
} from './types';

export type ReframeLayout = 'single' | 'gaming' | 'split' | 'fit' | 'manual';

// The built app is served by the backend itself, so it uses its own address ('') and works from any
// device. The dev server (port 3010) talks to the backend on port 8010.
export const API_BASE: string =
  import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:8010' : '');

/**
 * Throw an Error carrying the backend's message. FastAPI sends `detail` as a string for HTTPException
 * but as a list of {loc, msg} objects for validation errors, which used to surface as "[object Object]".
 */
/** Fired when the backend answers 401: the login screen takes over (see AuthGate). */
export const AUTH_REQUIRED_EVENT = 'shortsflow:auth-required';

/** fetch for the ShortsFlow API: sends the login cookie (also to the dev server's other port). */
async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, { credentials: 'include', ...init });
  if (res.status === 401 && !input.includes('/api/auth/')) {
    window.dispatchEvent(new Event(AUTH_REQUIRED_EVENT));
  }
  return res;
}

export interface AuthStatus {
  authenticated: boolean;
  password_set: boolean;
  /** No password yet, and this browser is on the PC that runs ShortsFlow. */
  can_setup: boolean;
  password_from_env: boolean;
}

export async function getAuthStatus(): Promise<AuthStatus> {
  const res = await apiFetch(`${API_BASE}/api/auth/status`);
  if (!res.ok) await throwApiError(res, 'ShortsFlow is not reachable');
  return res.json();
}

async function postAuth(path: string, body: unknown, fallback: string): Promise<AuthStatus> {
  const res = await apiFetch(`${API_BASE}/api/auth/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) await throwApiError(res, fallback);
  return res.json();
}

export const login = (password: string) => postAuth('login', { password }, 'Login failed');
export const setupPassword = (password: string) => postAuth('setup', { password }, 'Could not create the password');
export const changePassword = (current_password: string, new_password: string) =>
  postAuth('password', { current_password, new_password }, 'Could not change the password');

export async function logout(): Promise<void> {
  await apiFetch(`${API_BASE}/api/auth/logout`, { method: 'POST' });
}

async function throwApiError(res: Response, fallback: string): Promise<never> {
  let message = fallback;
  try {
    const body = await res.json();
    const detail = body?.detail;
    if (typeof detail === 'string' && detail.trim()) {
      message = detail;
    } else if (Array.isArray(detail) && detail.length > 0) {
      message = detail
        .map((d: { loc?: unknown[]; msg?: string }) => {
          const field = Array.isArray(d.loc) ? d.loc.filter((x) => x !== 'body').join('.') : '';
          return field ? `${field}: ${d.msg ?? 'invalid'}` : d.msg ?? 'invalid';
        })
        .join('; ');
    }
  } catch {
    // non-JSON error body: keep the fallback
  }
  throw new Error(`${message} (HTTP ${res.status})`);
}

export function mediaUrl(relPath: string | null | undefined): string {
  if (!relPath) return '';
  return `${API_BASE}/api/media/${relPath.replace(/^\/+/, '')}`;
}

export async function getHealth(): Promise<HealthInfo | null> {
  try {
    const res = await apiFetch(`${API_BASE}/health`);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function listJobs(): Promise<JobRecord[]> {
  const res = await apiFetch(`${API_BASE}/api/jobs`);
  if (!res.ok) await throwApiError(res, 'Failed to load jobs');
  return res.json();
}

export async function getJob(jobId: string): Promise<JobRecord> {
  const res = await apiFetch(`${API_BASE}/api/jobs/${jobId}`);
  if (!res.ok) await throwApiError(res, 'Job not found');
  return res.json();
}

export async function uploadVideoJob(params: {
  file: File;
  numClips: number;
  clipLength: ClipLengthPreset;
  captionTemplate: CaptionTemplateId;
  language: string;
  subtitleMode?: SubtitleMode;
  reframeMode?: ReframeLayout;
  autoPublish?: boolean;
  privacyStatus?: PrivacyStatus;
  rightsConfirmed: boolean;
}): Promise<JobRecord> {
  const form = new FormData();
  form.append('file', params.file);
  form.append('num_clips', String(params.numClips));
  form.append('clip_length', params.clipLength);
  form.append('caption_template', params.captionTemplate);
  form.append('language', params.language);
  form.append('subtitle_mode', params.subtitleMode ?? 'replace');
  form.append('reframe_mode', params.reframeMode ?? 'single');
  form.append('auto_publish', String(Boolean(params.autoPublish)));
  form.append('privacy_status', params.privacyStatus ?? 'public');
  form.append('rights_confirmed', String(params.rightsConfirmed));

  const res = await apiFetch(`${API_BASE}/api/jobs/upload`, { method: 'POST', body: form });
  if (!res.ok) await throwApiError(res, 'Upload failed');
  return res.json();
}

export async function probeJobUrl(url: string): Promise<ProbeUrlResult> {
  const res = await apiFetch(`${API_BASE}/api/jobs/probe-url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) await throwApiError(res, 'Could not preview video URL');
  return res.json();
}

export async function createJobFromPathOrUrl(params: {
  sourceType: 'local_path' | 'url';
  sourceInput: string;
  title?: string;
  rightsConfirmed: boolean;
  numClips: number;
  clipLength: ClipLengthPreset;
  captionTemplate: CaptionTemplateId;
  language: string;
  subtitleMode?: SubtitleMode;
  reframeMode?: ReframeLayout;
  autoPublish?: boolean;
  privacyStatus?: PrivacyStatus;
  sourceThumbnail?: string | null;
}): Promise<JobRecord> {
  const res = await apiFetch(`${API_BASE}/api/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source_type: params.sourceType,
      source_input: params.sourceInput,
      title: params.title,
      rights_confirmed: params.rightsConfirmed,
      num_clips: params.numClips,
      clip_length: params.clipLength,
      caption_template: params.captionTemplate,
      language: params.language,
      subtitle_mode: params.subtitleMode ?? 'replace',
      reframe_mode: params.reframeMode ?? 'single',
      auto_publish: Boolean(params.autoPublish),
      privacy_status: params.privacyStatus,
      source_thumbnail: params.sourceThumbnail,
    }),
  });
  if (!res.ok) await throwApiError(res, 'Failed to create job');
  return res.json();
}

export async function retryJob(jobId: string): Promise<JobRecord> {
  const res = await apiFetch(`${API_BASE}/api/jobs/${jobId}/retry`, { method: 'POST' });
  if (!res.ok) await throwApiError(res, 'Retry failed');
  return res.json();
}

export async function updateJob(jobId: string, patch: { title: string }): Promise<JobRecord> {
  const res = await apiFetch(`${API_BASE}/api/jobs/${jobId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) await throwApiError(res, 'Failed to rename project');
  return res.json();
}

export async function updateClip(
  clipId: string,
  patch: Partial<Pick<ClipRecord, 'title' | 'description' | 'hashtags' | 'tags' | 'hook_title' | 'caption_template' | 'approved'>>
): Promise<ClipRecord> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) await throwApiError(res, 'Failed to update clip');
  return res.json();
}

/** Title options, description, tags and hashtags for a clip (saved as suggestions, not applied). */
export async function suggestClipSeo(clipId: string): Promise<SeoSuggestions> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}/seo`, { method: 'POST' });
  if (!res.ok) await throwApiError(res, 'Could not write SEO');
  return res.json();
}

export async function rerenderClip(
  clipId: string,
  options?: {
    caption_template?: CaptionTemplateId;
    hook_title?: string;
    reframe_mode?: ReframeLayout;
    subtitle_mode?: SubtitleMode;
    include_hook_banner?: boolean;
    manual_center_x?: number;
  }
): Promise<ClipRecord> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}/rerender`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options || {}),
  });
  if (!res.ok) await throwApiError(res, 'Re-render failed');
  return res.json();
}

export async function deleteClip(clipId: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}`, { method: 'DELETE' });
  if (!res.ok) await throwApiError(res, 'Failed to delete clip');
}

export async function deleteJob(jobId: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/api/jobs/${jobId}`, { method: 'DELETE' });
  if (!res.ok) await throwApiError(res, 'Failed to delete project');
}

export async function getClip(clipId: string): Promise<ClipRecord> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}`);
  if (!res.ok) await throwApiError(res, 'Failed to load clip');
  return res.json();
}

export async function saveClipEditorState(
  clipId: string,
  payload: {
    editor_state: Record<string, unknown>;
    trim_start?: number;
    trim_end?: number;
    hook_title?: string;
    title?: string;
  }
): Promise<ClipRecord> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}/editor-state`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) await throwApiError(res, 'Failed to save editor state');
  return res.json();
}

/** Uncut, caption-free low-res render the editor plays; cached by the backend per layout. */
export async function renderEditorPreview(
  clipId: string,
  options: { aspect_ratio: string; reframe_mode: string; manual_center_x: number; subtitle_mode: SubtitleMode },
  signal?: AbortSignal
): Promise<{ video_url: string; duration: number; note: string | null }> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}/editor-preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
    signal,
  });
  if (!res.ok) await throwApiError(res, 'Preview failed');
  return res.json();
}

export interface SilenceInterval {
  start: number;
  end: number;
  duration: number;
}

export async function detectSilence(
  clipId: string
): Promise<{ silence_intervals: SilenceInterval[]; total_silence_sec: number }> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}/detect-silence`, { method: 'POST' });
  if (!res.ok) await throwApiError(res, 'Silence detection failed');
  return res.json();
}

export interface StudioExportOptions {
  resolution?: '1080p' | '4K';
  fps?: number;
  aspect_ratio?: '9:16' | '1:1' | '16:9';
  trim_start?: number;
  trim_end?: number;
  reframe_mode?: 'auto-follow' | 'split' | 'fit' | 'gaming' | 'manual';
  manual_center_x?: number;
  caption_preset?: CaptionTemplateId;
  burn_captions?: boolean;
  subtitle_mode?: SubtitleMode;
  /** Edited transcript words; set words_relative when times are relative to the clip start. */
  words?: { word: string; start: number; end: number; highlight?: string | null }[];
  /** Sections removed from the video, in seconds from the clip start. */
  cuts?: { start: number; end: number }[];
  /** Caption overrides; null fields keep the Brand Kit / template look. */
  caption_style?: {
    primaryAccent: string | null;
    defaultTextCase: string | null;
    defaultTypeface: string | null;
  };
  words_relative?: boolean;
  /** imageUrl must be an /api/media/... URL (uploaded B-roll); other URLs are skipped by the renderer. */
  broll_items?: { imageUrl: string; start: number; duration: number; label?: string }[];
  sfx_markers?: { type: string; time: number }[];
}

export interface StudioExportResult {
  status: string;
  video_url: string;
  thumbnail_url: string | null;
  width: number;
  height: number;
  fps: number;
  duration: number;
  size_bytes: number;
}

export async function exportStudioClip(
  clipId: string,
  options: StudioExportOptions
): Promise<StudioExportResult> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}/export-studio`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
  if (!res.ok) await throwApiError(res, 'Studio export failed');
  return res.json();
}

export async function uploadBrollFile(file: File): Promise<{ media_url: string; label: string; size: number }> {
  const form = new FormData();
  form.append('file', file);
  const res = await apiFetch(`${API_BASE}/api/upload-broll`, { method: 'POST', body: form });
  if (!res.ok) await throwApiError(res, 'B-Roll upload failed');
  return res.json();
}

// === Step 3: YouTube OAuth & Schedule ===

export async function getAutomationSettings(): Promise<AutomationSettings> {
  const res = await apiFetch(`${API_BASE}/api/settings`);
  if (!res.ok) await throwApiError(res, 'Failed to load settings');
  return res.json();
}

export async function updateAutomationSettings(
  patch: Partial<AutomationSettings>
): Promise<AutomationSettings> {
  const res = await apiFetch(`${API_BASE}/api/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) await throwApiError(res, 'Failed to update settings');
  return res.json();
}

export async function listScheduledClips(): Promise<ClipRecord[]> {
  const res = await apiFetch(`${API_BASE}/api/schedule`);
  if (!res.ok) await throwApiError(res, 'Failed to load schedule');
  return res.json();
}

export async function scheduleOrPublishClip(
  clipId: string,
  mode: 'now' | 'schedule',
  scheduledAt?: string,
  privacyStatus: PrivacyStatus = 'public'
): Promise<ClipRecord> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}/schedule`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode,
      scheduled_at: scheduledAt || null,
      privacy_status: privacyStatus,
    }),
  });
  if (!res.ok) await throwApiError(res, 'Schedule failed');
  return res.json();
}

export async function rescheduleClip(
  clipId: string,
  scheduledAt: string,
  privacyStatus?: PrivacyStatus
): Promise<ClipRecord> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}/schedule`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scheduled_at: scheduledAt, privacy_status: privacyStatus }),
  });
  if (!res.ok) await throwApiError(res, 'Could not update schedule');
  return res.json();
}

export async function retryClipUpload(clipId: string): Promise<ClipRecord> {
  const res = await apiFetch(`${API_BASE}/api/clips/${clipId}/retry-upload`, { method: 'POST' });
  if (!res.ok) await throwApiError(res, 'Upload retry failed');
  return res.json();
}

export async function autoScheduleClips(payload?: {
  clip_ids?: string[];
  start_date?: string;
  privacy_status?: PrivacyStatus;
}): Promise<ClipRecord[]> {
  const res = await apiFetch(`${API_BASE}/api/schedule/auto`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  if (!res.ok) await throwApiError(res, 'Auto-schedule failed');
  return res.json();
}

export async function getDashboardSummary(): Promise<DashboardSummary> {
  const res = await apiFetch(`${API_BASE}/api/dashboard/summary`);
  if (!res.ok) await throwApiError(res, 'Failed to load dashboard summary');
  return res.json();
}

export async function markAllNotificationsRead(): Promise<void> {
  await apiFetch(`${API_BASE}/api/notifications/read-all`, { method: 'POST' });
}

export async function getYouTubeStatus(): Promise<YouTubeStatus> {
  const res = await apiFetch(`${API_BASE}/api/youtube/status`);
  if (!res.ok) await throwApiError(res, 'Failed to check YouTube status');
  return res.json();
}

export async function verifyYouTubeConnection(): Promise<YouTubeStatus> {
  const res = await apiFetch(`${API_BASE}/api/youtube/verify`, { method: 'POST' });
  if (!res.ok) await throwApiError(res, 'Failed to verify YouTube connection');
  return res.json();
}

export async function getYouTubeAuthUrl(): Promise<string> {
  const res = await apiFetch(`${API_BASE}/api/youtube/auth-url`);
  if (!res.ok) await throwApiError(res, 'OAuth not configured');
  const data = await res.json();
  return data.auth_url;
}

export async function disconnectYouTube(): Promise<void> {
  await apiFetch(`${API_BASE}/api/youtube/disconnect`, { method: 'POST' });
}

// === Step 4: Autopilot ===

export async function listAutopilotRuns(): Promise<AutopilotRun[]> {
  const res = await apiFetch(`${API_BASE}/api/autopilot/runs`);
  if (!res.ok) return [];
  return res.json();
}

export async function scanAutopilotFolder(): Promise<JobRecord[]> {
  const res = await apiFetch(`${API_BASE}/api/autopilot/scan`, { method: 'POST' });
  if (!res.ok) await throwApiError(res, 'Autopilot scan failed');
  return res.json();
}

// === Semantic Moment Search & On-Demand Clipping ===

export async function searchJobMoments(
  jobId: string,
  query: string,
  topK: number = 3
): Promise<MomentSearchResponse> {
  const res = await apiFetch(`${API_BASE}/api/jobs/${jobId}/search-moments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, top_k: topK }),
  });
  if (!res.ok) await throwApiError(res, 'Semantic moment search failed');
  return res.json();
}

export async function clipCustomMoment(
  jobId: string,
  payload: {
    start_sec: number;
    end_sec: number;
    title?: string;
    hook_title?: string;
    caption_template?: CaptionTemplateId;
  }
): Promise<ClipRecord> {
  const res = await apiFetch(`${API_BASE}/api/jobs/${jobId}/clip-moment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) await throwApiError(res, 'Failed to generate custom moment clip');
  return res.json();
}
