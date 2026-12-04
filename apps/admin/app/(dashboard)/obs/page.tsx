import type { Metadata } from 'next';
import { ObsAdminPage } from '@/components/pages/Obs';

export const metadata: Metadata = { title: 'OBS Studio' };

export default function Page() {
  return <ObsAdminPage />;
}
