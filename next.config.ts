import type { NextConfig } from 'next';

const dev = process.env.NODE_ENV !== 'production';

// Security headers (spec section 10). The back office also gets a strict Content Security Policy;
// the storefront's CSP comes with its checkout work (it loads third-party payment and map scripts).
const common = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=()' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  ...(dev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }]),
];
const adminCsp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://cdn.shopify.com", // product photos are still on Shopify's CDN
  "connect-src 'self'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The PDF renderer (purchase orders, quotes, invoices) breaks when bundled; Node loads it as is.
  serverExternalPackages: ['@react-pdf/renderer'],
  devIndicators: { position: 'bottom-right' }, // bottom-left covers the back office's sign-out button
  async headers() {
    return [
      { source: '/:path*', headers: common },
      { source: '/admin/:path*', headers: [{ key: 'Content-Security-Policy', value: adminCsp }, { key: 'X-Frame-Options', value: 'DENY' }, { key: 'Cache-Control', value: 'no-store' }] },
      { source: '/till', headers: [{ key: 'Content-Security-Policy', value: adminCsp }, { key: 'X-Frame-Options', value: 'DENY' }, { key: 'Cache-Control', value: 'no-store' }] },
      { source: '/admin', headers: [{ key: 'Content-Security-Policy', value: adminCsp }, { key: 'X-Frame-Options', value: 'DENY' }, { key: 'Cache-Control', value: 'no-store' }] },
    ];
  },
  // `npm run check` builds into its own folder so it doesn't disturb a running dev server, and a dev server
  // started without --turbopack (plain `next dev`, webpack) gets its own too: two bundlers writing into one
  // .next overwrite each other's files and both fail ("Cannot find module …[turbopack]_runtime.js").
  distDir: process.env.NEXT_DIST_DIR || (dev && !process.env.TURBOPACK ? '.next-webpack' : '.next'),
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
