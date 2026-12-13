import type { MetadataRoute } from 'next';

// /robots.txt (pre-production test 13 Dec 2026, finding 16): keep crawlers out of the back office, the till,
// customer and checkout pages, the API and search results; point them at the sitemap.
const site = () => (process.env.SITE_URL ?? 'https://mrloriku.com').replace(/\/$/, '');

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/staff', '/till', '/account', '/checkout', '/cart', '/api', '/search'] }],
    sitemap: `${site()}/sitemap.xml`,
  };
}
