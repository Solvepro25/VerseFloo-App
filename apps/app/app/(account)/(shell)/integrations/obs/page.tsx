import type { Metadata } from 'next';
import { ObsIntegration } from '@/components/integrations/ObsIntegration';

export const metadata: Metadata = { title: 'OBS Studio' };

export default function ObsIntegrationPage() {
  return <ObsIntegration />;
}
