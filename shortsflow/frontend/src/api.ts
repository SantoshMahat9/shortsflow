import type {
  AutomationSettings,
  AutopilotRun,
  CaptionTemplateId,
  ClipLengthPreset,
  ClipRecord,
  HealthInfo,
  JobRecord,
  MomentSearchResponse,
  YouTubeStatus,
} from './types';

export const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8010';

export function mediaUrl(relPath: string | null | undefined): string {
  if (!relPath) return '';
  return `${API_BASE}/api/media/${relPath.replace(/^\/+/, '')}`;
}

export async function getHealth(): Promise<HealthInfo | null> {
  try {
    const res = await fetch(`${API_BASE}/health`);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function listJobs(): Promise<JobRecord[]> {
  const res = await fetch(`${API_BASE}/api/jobs`);
  if (!res.ok) throw new Error('Failed to load jobs');
  return res.json();
}

export async function getJob(jobId: string): Promise<JobRecord> {
  const res = await fetch(`${API_BASE}/api/jobs/${jobId}`);
  if (!res.ok) throw new Error('Job not found');
  return res.json();
}

export async function uploadVideoJob(params: {
  file: File;
  numClips: number;
  clipLength: ClipLengthPreset;
  captionTemplate: CaptionTemplateId;
  language: string;
  rightsConfirmed: boolean;
}): Promise<JobRecord> {
  const form = new FormData();
  form.append('file', params.file);
  form.append('num_clips', String(params.numClips));
  form.append('clip_length', params.clipLength);
  form.append('caption_template', params.captionTemplate);
  form.append('language', params.language);
  form.append('rights_confirmed', String(params.rightsConfirmed));

  const res = await fetch(`${API_BASE}/api/jobs/upload`, { method: 'POST', body: form });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Upload failed' }));
    throw new Error(err.detail || 'Upload failed');
  }
  return res.json();
}

export async function createJobFromPathOrUrl(params: {
  sourceType: 'local_path' | 'url';
  sourceInput: string;
  rightsConfirmed: boolean;
  numClips: number;
  clipLength: ClipLengthPreset;
  captionTemplate: CaptionTemplateId;
  language: string;
}): Promise<JobRecord> {
  const res = await fetch(`${API_BASE}/api/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      source_type: params.sourceType,
      source_input: params.sourceInput,
      rights_confirmed: params.rightsConfirmed,
      num_clips: params.numClips,
      clip_length: params.clipLength,
      caption_template: params.captionTemplate,
      language: params.language,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to create job' }));
    throw new Error(err.detail || 'Failed to create job');
  }
  return res.json();
}

export async function retryJob(jobId: string): Promise<JobRecord> {
  const res = await fetch(`${API_BASE}/api/jobs/${jobId}/retry`, { method: 'POST' });
  if (!res.ok) throw new Error('Retry failed');
  return res.json();
}

export async function updateClip(
  clipId: string,
  patch: Partial<Pick<ClipRecord, 'title' | 'description' | 'hashtags' | 'hook_title' | 'caption_template' | 'approved'>>
): Promise<ClipRecord> {
  const res = await fetch(`${API_BASE}/api/clips/${clipId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error('Failed to update clip');
  return res.json();
}

export async function rerenderClip(
  clipId: string,
  options?: {
    caption_template?: CaptionTemplateId;
    hook_title?: string;
    reframe_mode?: 'single' | 'split' | 'gaming' | 'sports' | 'manual';
    subtitle_mode?: 'original' | 'replace' | 'generate';
    include_hook_banner?: boolean;
    manual_center_x?: number;
  }
): Promise<ClipRecord> {
  const res = await fetch(`${API_BASE}/api/clips/${clipId}/rerender`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options || {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Re-render failed' }));
    throw new Error(err.detail || 'Re-render failed');
  }
  return res.json();
}

export async function deleteClip(clipId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/clips/${clipId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Failed to delete clip');
}

// === Step 3: YouTube OAuth & Schedule ===

export async function getAutomationSettings(): Promise<AutomationSettings> {
  const res = await fetch(`${API_BASE}/api/settings`);
  if (!res.ok) throw new Error('Failed to load settings');
  return res.json();
}

export async function updateAutomationSettings(
  patch: Partial<AutomationSettings>
): Promise<AutomationSettings> {
  const res = await fetch(`${API_BASE}/api/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error('Failed to update settings');
  return res.json();
}

export async function listScheduledClips(): Promise<ClipRecord[]> {
  const res = await fetch(`${API_BASE}/api/schedule`);
  if (!res.ok) throw new Error('Failed to load schedule');
  return res.json();
}

export async function scheduleOrPublishClip(
  clipId: string,
  mode: 'now' | 'schedule',
  scheduledAt?: string
): Promise<ClipRecord> {
  const res = await fetch(`${API_BASE}/api/clips/${clipId}/schedule`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode,
      scheduled_at: scheduledAt || null,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Schedule failed' }));
    throw new Error(err.detail || 'Schedule failed');
  }
  return res.json();
}

export async function getYouTubeStatus(): Promise<YouTubeStatus> {
  const res = await fetch(`${API_BASE}/api/youtube/status`);
  if (!res.ok) throw new Error('Failed to check YouTube status');
  return res.json();
}

export async function getYouTubeAuthUrl(): Promise<string> {
  const res = await fetch(`${API_BASE}/api/youtube/auth-url`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'OAuth not configured' }));
    throw new Error(err.detail || 'OAuth not configured');
  }
  const data = await res.json();
  return data.auth_url;
}

export async function disconnectYouTube(): Promise<void> {
  await fetch(`${API_BASE}/api/youtube/disconnect`, { method: 'POST' });
}

// === Step 4: Autopilot ===

export async function listAutopilotRuns(): Promise<AutopilotRun[]> {
  const res = await fetch(`${API_BASE}/api/autopilot/runs`);
  if (!res.ok) return [];
  return res.json();
}

export async function scanAutopilotFolder(): Promise<JobRecord[]> {
  const res = await fetch(`${API_BASE}/api/autopilot/scan`, { method: 'POST' });
  if (!res.ok) throw new Error('Autopilot scan failed');
  return res.json();
}

// === Semantic Moment Search & On-Demand Clipping ===

export async function searchJobMoments(
  jobId: string,
  query: string,
  topK: number = 3
): Promise<MomentSearchResponse> {
  const res = await fetch(`${API_BASE}/api/jobs/${jobId}/search-moments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, top_k: topK }),
  });
  if (!res.ok) throw new Error('Semantic moment search failed');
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
  const res = await fetch(`${API_BASE}/api/jobs/${jobId}/clip-moment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error('Failed to generate custom moment clip');
  return res.json();
}
