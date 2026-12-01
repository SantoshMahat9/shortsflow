import type { CaptionTemplateId } from '../types';
import type { BrandKitConfig, CaptionPreset } from '../types/studio';

/** Fonts that ship with Windows; '' keeps the template's own font (DejaVu Sans). */
export const CAPTION_FONTS = ['Arial Black', 'Impact', 'Segoe UI Black', 'Bahnschrift', 'Verdana', 'Trebuchet MS'];

/** Built-in look of each backend template (app/pipeline/captions.py), used for the live preview. */
export const TEMPLATE_LOOK: Record<CaptionTemplateId, { uppercase: boolean; color: string; box: boolean }> = {
  hormozi: { uppercase: true, color: '#FFEA00', box: false },
  karaoke: { uppercase: false, color: '#F58BFF', box: false },
  beast: { uppercase: true, color: '#4EE85E', box: false },
  box: { uppercase: false, color: '#FFE63C', box: true },
  clean: { uppercase: false, color: '#FFFFFF', box: false },
};

/** Every preset maps onto a real render template plus overrides the exporter applies. */
export const CAPTION_PRESETS: CaptionPreset[] = [
  { id: 'hormozi', name: 'Hormozi', category: 'Templates', template: 'hormozi', typeface: '', textCase: null, highlightColor: null },
  { id: 'karaoke', name: 'Karaoke', category: 'Templates', template: 'karaoke', typeface: '', textCase: null, highlightColor: null },
  { id: 'beast', name: 'Beast', category: 'Templates', template: 'beast', typeface: '', textCase: null, highlightColor: null },
  { id: 'box', name: 'Box', category: 'Templates', template: 'box', typeface: '', textCase: null, highlightColor: null },
  { id: 'clean', name: 'Clean', category: 'Templates', template: 'clean', typeface: '', textCase: null, highlightColor: null },
  { id: 'impact-yellow', name: 'Impact Yellow', category: 'Styles', template: 'beast', typeface: 'Impact', textCase: 'uppercase', highlightColor: 'yellow' },
  { id: 'black-emerald', name: 'Emerald Punch', category: 'Styles', template: 'hormozi', typeface: 'Arial Black', textCase: 'uppercase', highlightColor: 'emerald' },
  { id: 'pink-pop', name: 'Pink Pop', category: 'Styles', template: 'karaoke', typeface: 'Segoe UI Black', textCase: 'title', highlightColor: 'pink' },
  { id: 'cyan-box', name: 'Cyan Box', category: 'Styles', template: 'box', typeface: 'Bahnschrift', textCase: 'title', highlightColor: 'cyan' },
  { id: 'violet-clean', name: 'Violet Clean', category: 'Styles', template: 'clean', typeface: 'Trebuchet MS', textCase: 'title', highlightColor: 'violet' },
];

export const INITIAL_BRAND_KIT: BrandKitConfig = {
  brandName: '',
  primaryAccent: 'yellow',
  defaultTypeface: '',
  defaultTextCase: 'uppercase',
  autoEmojis: false,
  watermarkEnabled: false,
  watermarkText: '',
  safeZoneMarginPx: 64,
};
