import type { Metadata } from 'next';
import { AudienceScreen } from '@/components/console/AudienceScreen';

export const metadata: Metadata = { title: 'Audience screen', robots: { index: false } };

/** Public projector URL from the audience link (design 38: app.versefloo.com/present/K7F2-93QA). */
export default async function PresentPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <AudienceScreen code={code} initial={null} />;
}
