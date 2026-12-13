import { NextResponse, type NextRequest } from 'next/server';
import { searchWithoutNul } from '@/lib/strip-nul';

// Query parameters that never change what a page shows: Next's own (_rsc on in-page navigation) and ad tracking.
const IGNORED = /^(_rsc|utm_\w+|fbclid|gclid|msclkid)$/;
// Product, collection and industry pages are cached (ISR) at their plain address. With filters, sorting, paging or
// ?variant= they're rendered per request by the same page under /with-query (components/catalogue-routes.tsx).
const CACHED = /^\/(collections|industries)\/[^/]+$/;
const PRODUCT = /^\/products\/[^/]+$/;

export function middleware(req: NextRequest) {
  const { pathname, searchParams } = req.nextUrl;

  // /with-query is internal: an address typed or linked there goes to the plain one
  if (pathname === '/with-query' || pathname.startsWith('/with-query/')) {
    const url = req.nextUrl.clone();
    url.pathname = pathname.slice('/with-query'.length) || '/';
    return NextResponse.redirect(url, 308);
  }

  // A NUL character in the address (?q=%00) broke staff search on Postgres: send the same address without it
  const cleanSearch = searchWithoutNul(req.nextUrl.search);
  const nulPath = /%00|\u0000/i.test(pathname);
  if (cleanSearch !== null || nulPath) {
    const url = req.nextUrl.clone();
    if (nulPath) url.pathname = pathname.replace(/%00|\u0000/gi, '');
    if (cleanSearch !== null) url.search = cleanSearch;
    return NextResponse.redirect(url, 308);
  }

  // Exposes the request path to server components (Liquid's request.path).
  const headers = new Headers(req.headers);
  headers.set('x-pathname', pathname);

  const keys = [...searchParams.keys()].filter((k) => !IGNORED.test(k));
  if ((CACHED.test(pathname) && keys.length) || (PRODUCT.test(pathname) && keys.includes('variant'))) {
    const url = req.nextUrl.clone();
    url.pathname = `/with-query${pathname}`;
    return NextResponse.rewrite(url, { request: { headers } });
  }
  return NextResponse.next({ request: { headers } });
}

// The logo upload is left out: middleware reads at most 10 MB of a body, so a 10–15 MB logo arrived cut off and
// failed with "No file received." (QA loop 2026-12-03, W4-13)
export const config = { matcher: ['/((?!_next|assets|fonts|shop-images|favicon.ico|api/embroidery/upload).*)'] };
