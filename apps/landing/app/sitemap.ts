import type { MetadataRoute } from 'next';
import { urls } from '@versefloo/config';

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    { url: `${urls.site}/`, lastModified: now, changeFrequency: 'weekly', priority: 1 },
    { url: `${urls.site}/obs`, lastModified: now, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${urls.site}/privacy`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${urls.site}/terms`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${urls.site}/refund`, lastModified: now, changeFrequency: 'yearly', priority: 0.3 },
  ];
}
