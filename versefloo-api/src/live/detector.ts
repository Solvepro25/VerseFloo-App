/**
 * Detection layers for one final transcript segment (in memory only):
 *  1. rule-based references ("John 3:16", "Psalm twenty three")
 *  2. full-text quote match against verified local passages (Postgres FTS + word overlap)
 *  3. lexical-semantic re-ranking of FTS hits (word overlap ratio) — see DECISIONS.md D11
 *  4. Claude for ambiguous paraphrases (references only; capped below the auto-show threshold)
 * Song matching: title/author/credits metadata and stanza text of the church's active set.
 * Dependencies are injected so the replay harness can run it with fixtures.
 */
import { formatRef, parseOne, parseReferences, passageId, type ScriptureRef } from '../domain/bible/reference-parser.js';
import type { Candidate, Thresholds } from '../domain/decision.js';

export type SetSong = { id: string; title: string; author: string; credits: string | null; stanzas: string[]; stanzaLabels: string[]; displayCredits: boolean };

export type DetectorDeps = {
  /** Returns the verified passage, or null if it does not exist in this version. */
  passage(code: string, ref: ScriptureRef): Promise<{ text: string } | null>;
  quoteSearch(code: string, words: string[]): Promise<Array<{ book: string; chapter: number; verse: number; text: string }>>;
  reasoning: null | ((text: string, recent: string[], songTitles: string[]) => Promise<Array<{ reference: string; confidence: number; evidence: string }>>);
};

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

const CUES = /\b(bible|scripture|verse|chapter|it is written|the word says|says the lord|jesus said|psalmist|apostle|prophet)\b/i;

export function overlap(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const set = new Set(b);
  return a.filter((w) => set.has(w)).length / a.length;
}

export class Detector {
  contextBook: string | null = null;
  recent: string[] = [];
  private reasoningCalls: number[] = [];

  constructor(
    private deps: DetectorDeps,
    private opts: { reasoningPerHour: number },
  ) {}

  async scripture(text: string, code: string, t: Thresholds): Promise<{ candidates: Candidate[]; reasoningUsed: boolean }> {
    const out: Candidate[] = [];
    // layer 1: explicit references
    for (const r of parseReferences(text, { contextBook: this.contextBook })) {
      const exists = await this.deps.passage(code, r);
      if (!exists) continue;
      out.push({ kind: 'scripture', key: passageId(r), label: formatRef(r), confidence: r.confidence, layer: 'rule', evidence: 'spoken reference' });
      this.contextBook = r.book;
    }
    if (out.length) return { candidates: out, reasoningUsed: false };

    // layers 2–3: quote match on long enough segments
    const w = words(text);
    if (w.length >= 6) {
      const hits = await this.deps.quoteSearch(code, w);
      for (const h of hits) {
        const ratio = overlap(words(h.text), w);
        if (ratio < 0.6) continue;
        const ref: ScriptureRef = { book: h.book, chapter: h.chapter, verseStart: h.verse, chapterEnd: null, verseEnd: null };
        out.push({ kind: 'scripture', key: passageId(ref), label: formatRef(ref), confidence: Math.min(0.95, 0.5 + 0.5 * ratio), layer: ratio >= 0.85 ? 'quote' : 'semantic', evidence: `${Math.round(ratio * 100)}% word match` });
      }
      if (out.some((c) => c.confidence >= t.suggest)) return { candidates: out, reasoningUsed: false };
    }

    // layer 4: Claude for ambiguous paraphrases (budgeted)
    if (this.deps.reasoning && w.length >= 5 && CUES.test(text) && this.budgetOk()) {
      this.reasoningCalls.push(Date.now());
      const found = await this.deps.reasoning(text, this.recent, []);
      for (const c of found) {
        const ref = parseOne(c.reference);
        if (!ref) continue;
        if (!(await this.deps.passage(code, ref))) continue; // text must exist in a verified translation
        out.push({ kind: 'scripture', key: passageId(ref), label: formatRef(ref), confidence: Math.min(c.confidence, t.autoShow - 0.01), layer: 'reasoning', evidence: c.evidence.slice(0, 80) });
      }
      return { candidates: out, reasoningUsed: true };
    }
    return { candidates: out, reasoningUsed: false };
  }

  private budgetOk() {
    const hourAgo = Date.now() - 3600_000;
    this.reasoningCalls = this.reasoningCalls.filter((t) => t > hourAgo);
    return this.reasoningCalls.length < this.opts.reasoningPerHour;
  }

  /** Best matching (song, stanza) in the active set. Score = share of spoken words found in the stanza. */
  song(text: string, set: SetSong[], current: { songId: string; stanza: number } | null): { songId: string; stanza: number; score: number } | null {
    const w = words(text);
    if (w.length < 4) return null;
    let best: { songId: string; stanza: number; score: number } | null = null;
    for (const s of set) {
      // title / author / credits metadata ("let's sing Amazing Grace")
      const meta = words(`${s.title}`);
      if (meta.length >= 2 && overlap(meta, w) === 1) {
        const score = 0.8;
        if (!best || score > best.score) best = { songId: s.id, stanza: current?.songId === s.id ? current.stanza : 0, score };
      }
      s.stanzas.forEach((st, i) => {
        let score = overlap(w, words(st));
        // favour the next stanza of the song we are following
        if (current && current.songId === s.id && i === current.stanza + 1) score += 0.05;
        if (!best || score > best.score) best = { songId: s.id, stanza: i, score: Math.min(1, score) };
      });
    }
    return best;
  }

  remember(label: string) {
    this.recent.push(label);
    if (this.recent.length > 10) this.recent.shift();
  }
}
