import { ImageResponse } from 'next/og';
import { brand } from '@versefloo/config';

/** App icons generated from the logo mark (maroon rounded square, white letter). Static at build. */
export const dynamic = 'force-static';
const ICONS = { 'icon-192.png': [192, false], 'icon-512.png': [512, false], 'maskable-192.png': [192, true], 'maskable-512.png': [512, true], 'apple-180.png': [180, true] } as const;
type Name = keyof typeof ICONS;

export function generateStaticParams() {
  return Object.keys(ICONS).map((name) => ({ name }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const spec = ICONS[name as Name];
  if (!spec) return new Response('Not found', { status: 404 });
  const [size, maskable] = spec;
  // maskable icons fill the canvas (safe zone = inner 80%); "any" icons keep the rounded square
  const radius = maskable ? 0 : Math.round(size * 0.29);
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#7A1F2B', borderRadius: radius, color: '#fff', fontSize: Math.round(size * (maskable ? 0.42 : 0.55)), fontWeight: 700 }}>
        {brand.logoLetter}
      </div>
    ),
    { width: size, height: size },
  );
}
