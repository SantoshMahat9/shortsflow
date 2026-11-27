export type NavRoute =
  | 'create'
  | 'projects'
  | 'inspector'
  | 'channel-autopilot'
  | 'brand-kit'
  | 'calendar';

export type HudMode = 'feed' | 'tiktok' | 'reels' | 'clean';
export type ReframeMode = 'auto-follow' | 'split' | 'manual';
export type AspectRatioMode = '9:16' | '1:1' | '16:9';
export type HighlightColor = 'yellow' | 'emerald' | 'violet' | 'cyan' | 'pink';
export type TextCaseMode = 'uppercase' | 'title';

export interface TranscriptWord {
  id: string;
  text: string;
  start: number;
  end: number;
  isFiller?: boolean;
  highlight?: HighlightColor | null;
  isHookWord?: boolean;
  emoji?: string;
}

export interface TranscriptSegment {
  id: string;
  label: string;
  badgeText: string;
  badgeTone: 'tertiary' | 'primary' | 'neutral';
  start: number;
  end: number;
  words: TranscriptWord[];
}

export interface BrollItem {
  id: string;
  label: string;
  icon: 'layers' | 'memory' | 'sparkles';
  start: number;
  duration: number;
  imageUrl: string;
}

export type SfxType = 'whoosh' | 'boom' | 'rise' | 'pop' | 'tick';

export interface SfxMarker {
  id: string;
  label: string;
  time: number;
  type: SfxType;
}

export interface SpeechChunk {
  id: string;
  text: string;
  start: number;
  end: number;
  tag?: string;
  isClimax?: boolean;
  gapBefore?: number;
}

export interface ClipData {
  id: string;
  number: string;
  title: string;
  projectId: string;
  viralityScore: number;
  hookRankLabel: string;
  hookDiagnosticsScore: number;
  hookSummary: string;
  retentionDeltaLabel: string;
  retentionCurve: number[];
  pacingWpm: number;
  pacingLabel: string;
  rewatchScore: number;
  rewatchLabel: string;
  duration: number;
  initialPlayhead: number;
  videoUrl?: string | null;
  thumbnailUrl?: string | null;
  speakerImage: string;
  secondarySpeakerImage: string;
  presetName: string;
  typeface: string;
  textCase: TextCaseMode;
  keywordHighlight: HighlightColor;
  autoInsertEmojis: boolean;
  hudMode: HudMode;
  reframeMode: ReframeMode;
  aspectRatio: AspectRatioMode;
  trimStart: number;
  trimEnd: number;
  splitPoints: number[];
  segments: TranscriptSegment[];
  brollItems: BrollItem[];
  sfxMarkers: SfxMarker[];
  speechChunks: SpeechChunk[];
}

export interface ProjectItem {
  id: string;
  title: string;
  episodeLabel: string;
  sourceDuration: string;
  clipsGenerated: number;
  topVirality: number;
  createdAt: string;
  status: 'Ready' | 'Processing' | 'Scheduled';
  thumbnailUrl: string;
  speakerName: string;
}

export interface CaptionPreset {
  id: string;
  name: string;
  category: 'High-Retention' | 'Minimal' | 'Creator' | 'Editorial';
  typeface: string;
  textCase: TextCaseMode;
  highlightColor: HighlightColor;
  autoEmojis: boolean;
  sampleLine: string;
  accentWord: string;
}

export interface AutopilotChannel {
  id: string;
  platform: 'TikTok' | 'YouTube Shorts' | 'Instagram Reels' | 'LinkedIn Video';
  handle: string;
  connected: boolean;
  autoPublish: boolean;
  minVirality: number;
  cadence: string;
  aspectRatio: AspectRatioMode;
  queuedCount: number;
}

export interface BrandKitConfig {
  brandName: string;
  primaryAccent: HighlightColor;
  defaultTypeface: string;
  defaultTextCase: TextCaseMode;
  autoEmojis: boolean;
  watermarkEnabled: boolean;
  watermarkText: string;
  safeZoneMarginPx: number;
}

export interface CalendarPost {
  id: string;
  clipTitle: string;
  clipNumber: string;
  projectTitle: string;
  platform: 'TikTok' | 'YouTube Shorts' | 'Instagram Reels';
  dayIndex: number; // 0 = Mon ... 6 = Sun
  timeLabel: string;
  viralityScore: number;
  status: 'Scheduled' | 'Published' | 'Draft';
}
