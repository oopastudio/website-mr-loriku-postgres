import { NextResponse, type NextRequest } from 'next/server';

// Exposes the request path to server components (Liquid's request.path).
export function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set('x-pathname', req.nextUrl.pathname);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ['/((?!_next|assets|fonts|shop-images|favicon.ico).*)'] };
