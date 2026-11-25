import type { Metadata } from 'next';
import { SongDetail } from '@/components/library/SongDetail';

export const metadata: Metadata = { title: 'Song' };

/** Design 31 / 41. */
export default async function SongPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SongDetail id={decodeURIComponent(id)} />;
}
