import { urls, useMocks } from '@versefloo/config';
import { ObsLatestRelease, type ObsRelease } from '@versefloo/api-types';

export type ReleaseResult = { status: 'ok'; release: ObsRelease | null } | { status: 'unavailable' };

/** The newest published plugin release. A failed check is never reported as "nothing released". */
export async function getObsRelease(): Promise<ReleaseResult> {
  if (useMocks || !urls.api) return { status: 'ok', release: null };
  try {
    const res = await fetch(`${urls.api}/v1/obs/releases/latest`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { status: 'unavailable' };
    const parsed = ObsLatestRelease.safeParse(await res.json());
    return parsed.success ? { status: 'ok', release: parsed.data.release } : { status: 'unavailable' };
  } catch {
    return { status: 'unavailable' };
  }
}
