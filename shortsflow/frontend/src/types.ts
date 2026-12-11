import type { BrandKitConfig } from './types/studio';

export type CaptionTemplateId = 'hormozi' | 'karaoke' | 'beast' | 'box' | 'clean';
export type ClipLengthPreset = '15s' | '30s' | '45s' | '60s' | '<30s' | '30-60s' | '60-90s' | 'auto';
export type PrivacyStatus = 'public' | 'unlisted' | 'private';
/** replace (and the older generate): hide captions already in the video, add new | original: keep them, add none */
export type SubtitleMode = 'generate' | 'replace' | 'original';
export type NavTab = 'dashboard' | 'create' | 'library' | 'results' | 'inspector' | 'brandkit' | 'calendar' | 'autopilot';

export interface ClipRecord {
  id: string;
  job_id: string;
  rank: number;
  start_sec: number;
  end_sec: number;
  virality_score: number;
  hook_title: string;
  title: string;
  description: string;
  hashtags: string[];
  /** YouTube search tags (separate from hashtags). */
  tags?: string[] | null;
  /** Last SEO suggestions written for the clip. */
  seo?: SeoSuggestions | null;
  reason: string;
  caption_template: CaptionTemplateId;
  words?: Array<{ id?: string; word?: string; text?: string; start: number; end: number; isFiller?: boolean; highlight?: string | null; isHookWord?: boolean; emoji?: string }>;
  editor_state?: Record<string, unknown> | null;
  status: 'PENDING' | 'RENDERING' | 'READY' | 'APPROVED' | 'FAILED';
  approved: boolean;
  video_path: string | null;
  thumbnail_path: string | null;
  error_message: string | null;
  /** What the last render did, e.g. whether burned-in captions were found and blurred. */
  render_note?: string | null;
  scheduled_at: string | null;
  youtube_video_id: string | null;
  publish_status: string | null;
  privacy_status?: PrivacyStatus;
  uploaded_at?: string | null;
  publish_error?: string | null;
  created_at: string;
}

export interface SeoSuggestions {
  titles: string[];
  description: string;
  tags: string[];
  hashtags: string[];
  /** claude = written by Claude; groq = written by Groq Llama; basic = made from the clip's own words. */
  source: 'claude' | 'groq' | 'basic';
  note?: string | null;
  generated_at: string;
}

export interface JobRecord {
  id: string;
  title: string;
  source_type: 'upload' | 'local_path' | 'url' | 'autopilot';
  source_input: string;
  duration_sec: number | null;
  width: number | null;
  height: number | null;
  num_clips: number;
  clip_length: ClipLengthPreset;
  caption_template: CaptionTemplateId;
  language: string;
  subtitle_mode?: SubtitleMode;
  /** Default layout for the job's clips (single = face tracking). */
  reframe_mode?: 'single' | 'gaming' | 'split' | 'fit';
  status: string;
  stage: string;
  progress_pct: number;
  message: string;
  failed_stage: string | null;
  error_message: string | null;
  transcript_cached: boolean;
  is_autopilot?: boolean;
  auto_publish?: boolean;
  privacy_status?: PrivacyStatus | null;
  source_thumbnail?: string | null;
  created_at: string;
  updated_at: string;
  clips: ClipRecord[];
}

export interface HealthInfo {
  status: string;
  service: string;
  transcribe_backend: string;
  groq_configured: boolean;
  anthropic_configured: boolean;
  youtube_oauth_configured?: boolean;
  redis_mode?: boolean;
}

export interface AutomationSettings {
  daily_post_limit: number;
  autopilot_enabled: boolean;
  review_first: boolean;
  auto_titles?: boolean;
  auto_descriptions?: boolean;
  auto_captions?: boolean;
  auto_upload?: boolean;
  auto_schedule?: boolean;
  default_privacy?: PrivacyStatus;
  watch_dir: string;
  default_num_clips: number;
  default_clip_length: ClipLengthPreset;
  default_caption_template: CaptionTemplateId;
  default_language: string;
  default_publish_hour: number;
  daily_time_slots?: string[];
  preferred_days?: number[];
  /** null until the user saves a Brand Kit; then applied to every render. */
  brand_kit?: BrandKitConfig | null;
  /** IANA time zone used for the daily posting limit and Autopilot slots. */
  timezone?: string;
}

export interface YouTubeStatus {
  oauth_configured: boolean;
  connected: boolean;
  channel_title: string | null;
  channel_id?: string | null;
  channel_avatar?: string | null;
  channel_handle?: string | null;
  subscriber_count?: number | null;
  video_count?: number | null;
  scopes?: string[];
  token_valid?: boolean;
  updated_at: string | null;
}

export interface ProbeUrlResult {
  url: string;
  title: string;
  thumbnail_url?: string | null;
  duration_sec?: number | null;
  uploader?: string | null;
  extractor?: string | null;
}

export interface NotificationRecord {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  job_id?: string | null;
  clip_id?: string | null;
  read: boolean;
  created_at: string;
}

export interface DashboardSummary {
  youtube: YouTubeStatus;
  stats: {
    total_jobs: number;
    processing_jobs: number;
    total_clips: number;
    ready_clips: number;
    scheduled_clips: number;
    published_clips: number;
    failed_uploads: number;
    unread_notifications: number;
  };
  upcoming: ClipRecord[];
  history: ClipRecord[];
  notifications: NotificationRecord[];
}

export interface AutopilotRun {
  id: string;
  filename: string;
  file_path: string;
  job_id: string;
  status: string;
  created_at: string;
}

export interface MomentSearchHit {
  start_sec: number;
  end_sec: number;
  duration: number;
  score: number;
  relevance_pct: number;
  text: string;
  suggested_title: string;
}

export interface MomentSearchResponse {
  job_id: string;
  query: string;
  hits: MomentSearchHit[];
}
