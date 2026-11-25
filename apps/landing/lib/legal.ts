import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { brand } from '@versefloo/config';

export type LegalSlug = 'privacy' | 'terms' | 'refund';
export type LegalDoc = {
  slug: LegalSlug;
  title: string;
  updated: string;
  intro: string;
  sections: Array<{ id: string; heading: string; paragraphs: string[] }>;
};

/** Placeholders that resolve from packages/config. Anything else stays visible for the owner to fill. */
function resolve(text: string): string {
  return text
    .replaceAll('[SUPPORT EMAIL]', brand.supportEmail)
    .replaceAll('[COMPANY NAME]', brand.companyName)
    .replaceAll('{brand}', brand.name);
}

/**
 * Parses content/legal/<slug>.md: a `---` front-matter block (title, updated, intro) followed by
 * `## Heading` sections of plain paragraphs. Legal copy is edited there, never in JSX.
 */
export async function getLegalDoc(slug: LegalSlug): Promise<LegalDoc> {
  const file = await readFile(path.join(process.cwd(), 'content', 'legal', `${slug}.md`), 'utf8');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(file);
  if (!m) throw new Error(`content/legal/${slug}.md: missing front matter`);
  const meta = Object.fromEntries(
    (m[1] ?? '').split(/\r?\n/).map((l) => {
      const i = l.indexOf(':');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
  ) as Record<string, string>;
  const sections = (m[2] ?? '')
    .split(/^## /m)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((block) => {
      const [heading = '', ...rest] = block.split(/\r?\n/);
      const paragraphs = rest
        .join('\n')
        .split(/\r?\n\s*\r?\n/)
        .map((p) => resolve(p.replace(/\s+/g, ' ').trim()))
        .filter(Boolean);
      const id = heading
        .toLowerCase()
        .replace(/^\d+\.\s*/, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      return { id, heading: resolve(heading.trim()), paragraphs };
    });
  return {
    slug,
    title: resolve(meta.title ?? slug),
    updated: resolve(meta.updated ?? ''),
    intro: resolve(meta.intro ?? ''),
    sections,
  };
}
