import type { MetadataRoute } from 'next';
import { brand } from '@versefloo/config';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/overview',
    name: `${brand.name} Admin`,
    short_name: 'VF Admin',
    description: 'VerseFloo administration console.',
    start_url: '/overview',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#F7F5F1',
    theme_color: '#1B2340',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
