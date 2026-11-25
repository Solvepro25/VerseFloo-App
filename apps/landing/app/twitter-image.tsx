import { ImageResponse } from 'next/og';
import { brand } from '@versefloo/config';

export const alt = `${brand.name}: your church presentation, automatically`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** OG image composed from the hero (design 75): maroon scripture card on white. */
export default function OgImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', background: '#fff', padding: 72, flexDirection: 'column', justifyContent: 'space-between', color: '#1B2340' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div style={{ width: 56, height: 56, borderRadius: 16, background: '#7A1F2B', color: '#fff', fontSize: 32, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {brand.logoLetter}
          </div>
          <div style={{ fontSize: 34, fontWeight: 700 }}>{brand.name}</div>
        </div>
        <div style={{ display: 'flex', fontSize: 72, fontWeight: 700, lineHeight: 1.1 }}>
          Your church presentation,&nbsp;<span style={{ color: '#7A1F2B' }}>automatically.</span>
        </div>
        <div style={{ display: 'flex', background: '#7A1F2B', color: '#fff', borderRadius: 24, padding: 32, fontSize: 30, fontFamily: 'Georgia, serif' }}>
          For God so loved the world… · John 3:16 · KJV
        </div>
      </div>
    ),
    size,
  );
}
