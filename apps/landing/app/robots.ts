import type { MetadataRoute } from 'next';
import { urls } from '@versefloo/config';

export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', allow: '/' }], sitemap: `${urls.site}/sitemap.xml`, host: urls.site };
}
