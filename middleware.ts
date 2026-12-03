import { NextResponse, type NextRequest } from 'next/server';

// Exposes the request path to server components (Liquid's request.path).
export function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set('x-pathname', req.nextUrl.pathname);
  return NextResponse.next({ request: { headers } });
}

// The logo upload is left out: middleware reads at most 10 MB of a body, so a 10–15 MB logo arrived cut off and
// failed with "No file received." (QA loop 2026-12-03, W4-13)
export const config = { matcher: ['/((?!_next|assets|fonts|shop-images|favicon.ico|api/embroidery/upload).*)'] };
