import type { Metadata } from 'next';
import { MySongs } from '@/components/library/MySongs';

export const metadata: Metadata = { title: 'My songs' };

/** Design 32 / 42. */
export default function MySongsPage() {
  return <MySongs />;
}
