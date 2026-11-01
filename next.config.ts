import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // `npm run check` builds into its own folder so it doesn't disturb a running dev server
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Shopify URL redirects that the site's own menus still link to.
  // The full list (407) lives in Shopify admin > Navigation > URL redirects; import it with the backend.
  async redirects() {
    return [
      { source: '/pages/embroidery-and-high-transfer', destination: '/pages/embroidery', permanent: true },
      { source: '/pages/no-embroidery-heat-transfer', destination: '/pages/uv-dtf-stickers', permanent: true },
    ];
  },
};

export default nextConfig;
