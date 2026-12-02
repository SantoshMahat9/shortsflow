import React, { useState } from 'react';
import { Check, Loader2, Sparkles, Wand2, X } from 'lucide-react';
import { suggestClipSeo } from '../api';
import type { SeoSuggestions } from '../types';

/** YouTube limits, mirrored from backend app/services/seo.py. */
const TITLE_IDEAL = 60;
const TITLE_LIMIT = 100;
const TAGS_CHAR_LIMIT = 500;

/** Characters YouTube counts for tags: commas, and quotes around tags with spaces. */
export function tagsCharCount(tags: string[]): number {
  return tags.reduce((n, t) => n + t.length + (t.includes(' ') ? 2 : 0), 0) + Math.max(0, tags.length - 1);
}

export function parseTags(text: string): string[] {
  return text
    .split(',')
    .map((t) => t.replace(/^#/, '').trim())
    .filter(Boolean);
}

interface SeoPanelProps {
  clipId: string;
  /** Suggestions saved on the clip from an earlier run. */
  saved: SeoSuggestions | null | undefined;
  onUseTitle: (title: string) => void;
  onUseDescription: (description: string) => void;
  onUseTags: (tags: string[]) => void;
  onUseHashtags: (hashtags: string[]) => void;
  onClose: () => void;
}

export const SeoPanel: React.FC<SeoPanelProps> = ({
  clipId,
  saved,
  onUseTitle,
  onUseDescription,
  onUseTags,
  onUseHashtags,
  onClose,
}) => {
  const [seo, setSeo] = useState<SeoSuggestions | null>(saved ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [used, setUsed] = useState<string[]>([]);

  const generate = async () => {
    setBusy(true);
    setError(null);
    setUsed([]);
    try {
      setSeo(await suggestClipSeo(clipId));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not write SEO');
    } finally {
      setBusy(false);
    }
  };

  const use = (key: string, fn: () => void) => {
    fn();
    setUsed((prev) => [...prev, key]);
  };

  const UseButton: React.FC<{ id: string; onClick: () => void }> = ({ id, onClick }) => (
    <button
      type="button"
      onClick={() => use(id, onClick)}
      className="shrink-0 inline-flex items-center gap-1 rounded-md bg-primary-container/30 px-2 py-1 text-[11px] font-semibold text-primary hover:bg-primary-container hover:text-white cursor-pointer"
    >
      {used.includes(id) ? <Check className="h-3 w-3" /> : null}
      {used.includes(id) ? 'Used' : 'Use'}
    </button>
  );

  return (
    <div className="space-y-3 rounded-xl border border-primary/30 bg-surface-container-lowest p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-on-surface">
          <Wand2 className="h-3.5 w-3.5 text-primary" /> YouTube SEO
        </span>
        <button type="button" onClick={onClose} aria-label="Close SEO" className="text-outline hover:text-on-surface cursor-pointer">
          <X className="h-4 w-4" />
        </button>
      </div>

      <button
        type="button"
        onClick={generate}
        disabled={busy}
        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary-container py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
        {busy ? 'Writing...' : seo ? 'Write new suggestions' : 'Write title, description & tags'}
      </button>

      {error && <p className="text-[11px] text-red-300">{error}</p>}

      {seo && (
        <div className="space-y-3">
          {seo.note && (
            <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5 text-[11px] text-amber-200">
              {seo.note}
            </p>
          )}

          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold text-on-surface-variant">Title options</span>
            {seo.titles.map((title, i) => (
              <div key={title} className="flex items-start gap-2 rounded-lg bg-surface-container px-2.5 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-on-surface break-words">{title}</p>
                  <span
                    className={`font-code text-[10px] ${
                      title.length > TITLE_LIMIT ? 'text-red-300' : title.length > TITLE_IDEAL ? 'text-amber-300' : 'text-outline'
                    }`}
                    title={`Under ${TITLE_IDEAL} characters shows in full on most phones`}
                  >
                    {title.length}/{TITLE_IDEAL}
                  </span>
                </div>
                <UseButton id={`title-${i}`} onClick={() => onUseTitle(title)} />
              </div>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-on-surface-variant">Description</span>
              <UseButton id="description" onClick={() => onUseDescription(seo.description)} />
            </div>
            <p className="whitespace-pre-line rounded-lg bg-surface-container px-2.5 py-1.5 text-xs text-on-surface-variant">
              {seo.description}
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-on-surface-variant">
                Tags <span className="font-code font-normal text-outline">({tagsCharCount(seo.tags)}/{TAGS_CHAR_LIMIT})</span>
              </span>
              <UseButton id="tags" onClick={() => onUseTags(seo.tags)} />
            </div>
            <div className="flex flex-wrap gap-1">
              {seo.tags.map((t) => (
                <span key={t} className="rounded bg-surface-container px-1.5 py-0.5 text-[11px] text-on-surface-variant">
                  {t}
                </span>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-on-surface-variant">Hashtags</span>
              <UseButton id="hashtags" onClick={() => onUseHashtags(seo.hashtags)} />
            </div>
            <p className="font-code text-[11px] text-primary">{seo.hashtags.join(' ')}</p>
          </div>

          <button
            type="button"
            onClick={() =>
              use('all', () => {
                if (seo.titles[0]) onUseTitle(seo.titles[0]);
                onUseDescription(seo.description);
                onUseTags(seo.tags);
                onUseHashtags(seo.hashtags);
              })
            }
            className="w-full rounded-lg bg-surface-container-high py-1.5 text-xs font-semibold text-on-surface hover:bg-surface-container-highest cursor-pointer"
          >
            {used.includes('all') ? 'Used everything' : 'Use first title + everything'}
          </button>
          <p className="text-[11px] text-outline">Nothing changes on the clip until you press Save Edits.</p>
        </div>
      )}
    </div>
  );
};
