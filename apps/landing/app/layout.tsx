import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import { brand, urls } from '@versefloo/config';
import './globals.css';

// Self-hosted at build time by next/font (no runtime request to Google).
const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin', 'latin-ext', 'vietnamese'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-jakarta',
  display: 'swap',
});

const description =
  'Let AI listen, understand and display Bible scriptures and worship lyrics on your church screen, while you focus on the ministry.';

export const metadata: Metadata = {
  metadataBase: new URL(urls.site),
  title: { default: `${brand.name}: your church presentation, automatically`, template: `%s · ${brand.name}` },
  description,
  applicationName: brand.name,
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    siteName: brand.name,
    title: `${brand.name}: your church presentation, automatically`,
    description,
    url: '/',
  },
  twitter: { card: 'summary_large_image', title: brand.name, description },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = { themeColor: '#7A1F2B', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={jakarta.variable}>
      <body className="bg-page text-navy">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-[16px] focus:top-[16px] focus:z-50 focus:rounded-[10px] focus:bg-white focus:px-[16px] focus:py-[10px]">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
