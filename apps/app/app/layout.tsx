import { ErrorReporting } from '@/lib/error-reporting';
import type { Metadata, Viewport } from 'next';
import { fontVariables } from '@versefloo/tokens/font';
import { brand } from '@versefloo/config';
import { Providers } from '@/components/Providers';
import './globals.css';


export const metadata: Metadata = {
  title: { default: brand.name, template: `%s · ${brand.name}` },
  description: 'Live console for Bible scriptures and worship lyrics on your church screen.',
  applicationName: brand.name,
  manifest: '/manifest.webmanifest',
  robots: { index: false, follow: false },
  // iOS standalone (Add to Home Screen)
  appleWebApp: { capable: true, title: brand.name, statusBarStyle: 'default' },
  icons: { icon: [{ url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }], apple: [{ url: '/icons/apple-180.png', sizes: '180x180' }] },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { themeColor: '#7A1F2B', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={fontVariables}>
      <body className="bg-page text-navy">
        <ErrorReporting app="app" />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
