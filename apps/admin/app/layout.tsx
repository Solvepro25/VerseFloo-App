import { ErrorReporting } from '@/lib/error-reporting';
import { ServiceWorkerRegister } from '@/components/ServiceWorkerRegister';
import type { Metadata, Viewport } from 'next';
import { brand } from '@versefloo/config';
import { fontVariables } from '@versefloo/tokens/font';
import { Providers } from '@/components/Providers';
import './globals.css';

export const metadata: Metadata = {
  appleWebApp: { capable: true, title: brand.name, statusBarStyle: 'default' },
  icons: { icon: [{ url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }], apple: [{ url: '/icons/apple-180.png', sizes: '180x180' }] },
  title: { default: `${brand.name} Admin`, template: `%s · ${brand.name} Admin` },
  // the admin console is never indexed (also sent as X-Robots-Tag)
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export const viewport: Viewport = { themeColor: '#1B2340', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={fontVariables}>
      <body className="bg-page text-navy">
        <ErrorReporting app="admin" />
        <ServiceWorkerRegister />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
