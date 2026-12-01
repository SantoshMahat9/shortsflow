import type { CaptionTemplateId, SubtitleMode } from '../types';

export type HudMode = 'feed' | 'tiktok' | 'reels' | 'clean';
export type ReframeMode = 'auto-follow' | 'gaming' | 'split' | 'fit' | 'manual';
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
}

export interface TranscriptSegment {
  id: string;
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

/** A section removed from the video, in seconds from the clip start. */
export interface TimelineCut {
  id: string;
  start: number;
  end: number;
  reason: 'silence' | 'filler' | 'manual';
}

export interface ClipData {
  /** Backend clip id. */
  id: string;
  projectId: string;
  number: string;
  title: string;
  /** 0 for clips the user picked by hand. */
  viralityScore: number;
  reason: string;
  duration: number;
  thumbnailUrl: string;
  template: CaptionTemplateId;
  /** replace: hide the video's own captions and add new ones; original: keep them and add none. */
  subtitleMode: SubtitleMode;
  presetName: string;
  /** Caption overrides: '' / null keep the template's own look. */
  typeface: string;
  textCase: TextCaseMode | null;
  keywordHighlight: HighlightColor | null;
  hudMode: HudMode;
  reframeMode: ReframeMode;
  /** Crop centre (0 left .. 1 right) for the manual layout. */
  manualCenterX: number;
  aspectRatio: AspectRatioMode;
  trimStart: number;
  trimEnd: number;
  splitPoints: number[];
  cuts: TimelineCut[];
  segments: TranscriptSegment[];
  brollItems: BrollItem[];
  sfxMarkers: SfxMarker[];
}

export interface CaptionPreset {
  id: string;
  name: string;
  category: 'Templates' | 'Styles';
  template: CaptionTemplateId;
  typeface: string;
  textCase: TextCaseMode | null;
  highlightColor: HighlightColor | null;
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
