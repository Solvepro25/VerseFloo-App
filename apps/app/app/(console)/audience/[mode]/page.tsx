import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { isDemo } from '@/services';
import { AudienceScreen } from '@/components/console/AudienceScreen';
import { SAMPLE } from '@/lib/audience-samples';

export const metadata: Metadata = { title: 'Audience screen', robots: { index: false } };

const MODES = ['scripture', 'lyrics', 'waiting'] as const;
export function generateStaticParams() {
  return MODES.map((mode) => ({ mode }));
}

/**
 * Projector view per mode (design 47 scripture · 49 lyrics · 51 waiting). It starts in the
 * given mode (design sample content in demo mode) and then follows the console live.
 */
export default async function AudienceModePage({ params }: { params: Promise<{ mode: string }> }) {
  const { mode } = await params;
  if (!(MODES as readonly string[]).includes(mode)) notFound();
  const m = mode as (typeof MODES)[number];
  return <AudienceScreen code="local" initial={isDemo || m === 'waiting' ? SAMPLE[m] : null} />;
}
