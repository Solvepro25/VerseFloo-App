import { NextResponse, type NextRequest } from 'next/server';

/**
 * Route protection for the customer app. The API sets an httpOnly session cookie on
 * .versefloo.com after code verification; this middleware only checks it is present and
 * sends signed-out visitors to /sign-in. The API validates it on every request.
 * In demo mode (NEXT_PUBLIC_USE_MOCKS=true) pages are browsable without a session.
 */
const PUBLIC = [/^\/sign-in/, /^\/setup/, /^\/confirm-email/, /^\/offline/, /^\/present\//, /^\/audience\//, /^\/sw\.js$/, /^\/manifest\.webmanifest$/, /^\/icons\//];
const COOKIE = process.env.SESSION_COOKIE_NAME || 'vf_session';

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (pathname === '/') return NextResponse.redirect(new URL('/console', req.url));
  // the path named in the OBS addendum (DECISIONS D27)
  if (pathname === '/app/integrations/obs') return NextResponse.redirect(new URL('/integrations/obs', req.url));
  if (process.env.NEXT_PUBLIC_API_MODE === 'mock' || process.env.NEXT_PUBLIC_USE_MOCKS === 'true') return NextResponse.next();
  if (PUBLIC.some((r) => r.test(pathname))) return NextResponse.next();
  if (req.cookies.get(COOKIE)?.value) return NextResponse.next();
  const url = new URL('/sign-in', req.url);
  url.searchParams.set('next', pathname + search);
  return NextResponse.redirect(url);
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
