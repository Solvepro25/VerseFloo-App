import { NextResponse, type NextRequest } from 'next/server';

/**
 * Admin route protection. The API sets an httpOnly staff session cookie after password + TOTP;
 * this middleware only checks it exists (the API validates it and enforces roles on every call;
 * the client hides what the role cannot use). Demo mode (NEXT_PUBLIC_USE_MOCKS=true) is browsable.
 */
const COOKIE = process.env.ADMIN_SESSION_COOKIE_NAME || 'vf_admin_session';
const PUBLIC = [/^\/login/, /^\/robots\.txt$/, /^\/sw\.js$/, /^\/manifest\.webmanifest$/, /^\/icons\//, /^\/offline/];

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (pathname === '/') return NextResponse.redirect(new URL('/overview', req.url));
  if (process.env.NEXT_PUBLIC_API_MODE === 'mock' || process.env.NEXT_PUBLIC_USE_MOCKS === 'true') return NextResponse.next();
  if (PUBLIC.some((r) => r.test(pathname))) return NextResponse.next();
  if (req.cookies.get(COOKIE)?.value) return NextResponse.next();
  const url = new URL('/login', req.url);
  url.searchParams.set('next', pathname + search);
  return NextResponse.redirect(url);
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
