/**
 * Decision engine (pure). Takes scored candidates from the detection layers and decides what to do:
 * show automatically (auto mode and confidence >= autoShow), suggest (>= suggest), or ignore.
 * In manual mode nothing is ever shown automatically.
 */
export type Thresholds = { autoShow: number; suggest: number; songLock: number };
export const DEFAULT_THRESHOLDS: Thresholds = { autoShow: 0.85, suggest: 0.6, songLock: 0.75 };

export type Candidate = {
  kind: 'scripture';
  key: string; // e.g. "JHN.3.16" — dedupe key
  label: string; // "John 3:16"
  confidence: number;
  layer: 'rule' | 'quote' | 'semantic' | 'reasoning';
  evidence?: string; // short reason; never a transcript excerpt longer than a few words
};

export type Decision = { action: 'show'; candidate: Candidate } | { action: 'suggest'; candidates: Candidate[] } | { action: 'none' };

export function validateThresholds(t: Thresholds): string[] {
  const p: string[] = [];
  for (const k of ['autoShow', 'suggest', 'songLock'] as const) if (!(t[k] >= 0 && t[k] <= 1)) p.push(`${k} must be between 0 and 1`);
  if (t.suggest > t.autoShow) p.push('suggest threshold must not exceed the auto-show threshold');
  return p;
}

export function decide(
  candidates: Candidate[],
  opts: { mode: 'auto' | 'manual'; thresholds: Thresholds; currentKey: string | null; recentlyShown?: string[] },
): Decision {
  // best candidate per key
  const best = new Map<string, Candidate>();
  for (const c of candidates) {
    const prev = best.get(c.key);
    if (!prev || c.confidence > prev.confidence) best.set(c.key, c);
  }
  const ranked = [...best.values()].sort((a, b) => b.confidence - a.confidence);
  const top = ranked[0];
  if (!top) return { action: 'none' };

  if (opts.mode === 'auto' && top.confidence >= opts.thresholds.autoShow && top.key !== opts.currentKey) {
    // two different strong candidates that are close → ambiguous, ask instead
    const second = ranked[1];
    if (!second || top.confidence - second.confidence >= 0.05 || second.confidence < opts.thresholds.autoShow) {
      return { action: 'show', candidate: top };
    }
  }
  const suggestions = ranked.filter((c) => c.confidence >= opts.thresholds.suggest && c.key !== opts.currentKey).slice(0, 3);
  return suggestions.length ? { action: 'suggest', candidates: suggestions } : { action: 'none' };
}

/** Song following: only move to a new song/stanza when the match is strong enough (no jumping on weak matches). */
export function shouldFollowSong(score: number, current: { songId: string; stanza: number } | null, next: { songId: string; stanza: number }, t: Thresholds): boolean {
  if (score < t.songLock) return false;
  if (!current) return true;
  if (current.songId !== next.songId) return score >= Math.min(0.95, t.songLock + 0.1); // switching songs needs more evidence
  return next.stanza !== current.stanza;
}
