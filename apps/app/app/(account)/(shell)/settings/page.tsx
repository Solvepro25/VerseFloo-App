import type { Metadata } from 'next';
import { Settings } from '@/components/account/Settings';

export const metadata: Metadata = { title: 'Settings' };

/** Design 27 / 16. */
export default function SettingsPage() {
  return <Settings />;
}
