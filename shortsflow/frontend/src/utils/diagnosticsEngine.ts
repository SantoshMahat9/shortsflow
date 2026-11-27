import { ClipData } from '../types/studio';

export interface CalculatedDiagnostics {
  hookScore: number;
  hookSummary: string;
  pacingWpm: number;
  pacingLabel: string;
  retentionCurve: number[];
  retentionDeltaLabel: string;
  rewatchScore: number;
  rewatchLabel: string;
}

const POWER_WORDS = new Set([
  'how', 'why', 'what', 'secret', 'never', 'huge', 'stop', 'best', 'worst',
  'insane', 'recreated', 'survived', 'money', 'million', 'dollar', 'real',
  'life', 'game', 'games', 'win', 'challenge', 'nobody', 'truth', 'look',
  'watch', 'first', 'last', 'warning', 'crazy', '100', '100,000', '250,000'
]);

export function calculateClipDiagnostics(clip: ClipData): CalculatedDiagnostics {
  const allWords = clip.segments.flatMap((s) => s.words);
  const totalWords = allWords.length;
  const effectiveDuration = Math.max(1, (clip.trimEnd || clip.duration) - (clip.trimStart || 0));

  // 1. Pacing Speed (WPM)
  const pacingWpm = Math.max(60, Math.round((totalWords / (effectiveDuration / 60))));
  let pacingLabel = 'Optimal';
  if (pacingWpm > 195) {
    pacingLabel = 'Very Fast';
  } else if (pacingWpm >= 160) {
    pacingLabel = 'Optimal Shorts';
  } else if (pacingWpm >= 130) {
    pacingLabel = 'Conversational';
  } else {
    pacingLabel = 'Slow Pacing';
  }

  // 2. Hook Score (0 - 100) based on first 3.2 seconds
  const hookWords = allWords.filter((w) => w.start <= 3.2);
  let powerWordCount = 0;
  for (const w of hookWords) {
    const clean = w.text.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (POWER_WORDS.has(clean) || /\d/.test(clean)) {
      powerWordCount += 1;
    }
  }

  const hookTitleLen = (clip.title || '').trim().length;
  let hookScore = 72;
  // Reward punchy opening word density (6-12 words in first 3s)
  if (hookWords.length >= 6 && hookWords.length <= 13) hookScore += 12;
  else if (hookWords.length > 0) hookScore += 6;

  // Reward power words
  hookScore += Math.min(12, powerWordCount * 4);

  // Reward concise title
  if (hookTitleLen > 10 && hookTitleLen < 55) hookScore += 4;
  hookScore = Math.min(99, Math.max(60, hookScore));

  const hookSummary =
    hookScore >= 90
      ? 'Exceptional opening hook: high verbal energy and strong curiosity gap.'
      : hookScore >= 80
      ? 'Solid retention opening: punchy phrasing with clear focal topic.'
      : 'Moderate opening: consider tightening initial pauses to improve 3s retention.';

  // 3. Predicted Retention Curve (10 sample points across duration)
  const initialDrop = Math.max(4, Math.round(18 - (hookScore / 100) * 12));
  const retentionCurve: number[] = [100];
  let cur = 100 - initialDrop;
  retentionCurve.push(cur);

  const pacingFactor = pacingWpm >= 160 && pacingWpm <= 200 ? 0.8 : 1.4;
  for (let i = 2; i < 9; i++) {
    const decay = (Math.sin(i) * 1.5 + 2.0) * pacingFactor;
    cur = Math.max(38, Math.round(cur - decay));
    retentionCurve.push(cur);
  }
  // Rewatch loop lift at the final 10%
  const loopLift = effectiveDuration < 45 ? 6 : 2;
  retentionCurve.push(Math.min(98, Math.round(cur + loopLift)));

  const avgRetention = Math.round(retentionCurve.reduce((a, b) => a + b, 0) / retentionCurve.length);
  const deltaVsAvg = Math.round(((avgRetention - 55) / 55) * 100);
  const retentionDeltaLabel = `${deltaVsAvg >= 0 ? '+' : ''}${deltaVsAvg}% vs avg`;

  // 4. Rewatch Score (1.0 - 10.0)
  const brevityScore = effectiveDuration <= 35 ? 2.5 : effectiveDuration <= 55 ? 1.5 : 0.8;
  const pacingBonus = pacingWpm >= 165 ? 1.5 : 0.8;
  const rewatchScore = Math.min(9.9, +(6.0 + brevityScore + pacingBonus).toFixed(1));
  const rewatchLabel = rewatchScore >= 8.8 ? 'High Loop' : rewatchScore >= 7.5 ? 'Moderate' : 'Standard';

  return {
    hookScore,
    hookSummary,
    pacingWpm,
    pacingLabel,
    retentionCurve,
    retentionDeltaLabel,
    rewatchScore,
    rewatchLabel,
  };
}
