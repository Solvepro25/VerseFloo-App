/** Plugin version rules (pure): semantic version ordering and which versions may connect. */

const SEMVER = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-([0-9A-Za-z.-]{1,40}))?$/;

export function isVersion(v: string): boolean {
  return SEMVER.test(v);
}

function parse(v: string) {
  const m = SEMVER.exec(v);
  if (!m) throw new Error(`Invalid version: ${v.slice(0, 40)}`);
  return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4]?.split('.') ?? null };
}

/** Negative when a < b, 0 when equal, positive when a > b (semver precedence). */
export function compareVersions(a: string, b: string): number {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i]! - y.core[i]!;
  if (!x.pre || !y.pre) return (x.pre ? 0 : 1) - (y.pre ? 0 : 1);
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

export type Support = 'supported' | 'deprecated' | 'disabled';
export type SupportRules = { minimumVersion: string | null; releases: Array<{ version: string; support: 'SUPPORTED' | 'DEPRECATED' | 'DISABLED' }> };

/** Disabled versions may not connect; deprecated ones may, with a warning. */
export function pluginSupport(version: string, rules: SupportRules): Support {
  if (!isVersion(version)) return 'disabled';
  if (rules.minimumVersion && compareVersions(version, rules.minimumVersion) < 0) return 'disabled';
  const release = rules.releases.find((r) => r.version === version);
  if (release?.support === 'DISABLED') return 'disabled';
  return release?.support === 'DEPRECATED' ? 'deprecated' : 'supported';
}
