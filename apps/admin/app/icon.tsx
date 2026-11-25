import { ImageResponse } from 'next/og';
import { brand } from '@versefloo/config';

export const size = { width: 64, height: 64 };
export const contentType = 'image/png';

/** Favicon from the logo mark (maroon rounded square, white letter). */
export default function Icon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#7A1F2B', borderRadius: 18, color: '#fff', fontSize: 40, fontWeight: 700 }}>
        {brand.logoLetter}
      </div>
    ),
    size,
  );
}
