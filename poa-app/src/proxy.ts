import { NextResponse, type NextRequest } from 'next/server'
import { CONSOLE_COOKIE, consoleTokenOk } from '@/lib/console-auth'

// The Admin pages (/admin, /api/admin) and the Knowledge tab (/knowledge) on a deployed site.
// Development: open. Production: 404, unless CONSOLE_PASSWORD is set and the app points at the FinPrim sandbox;
// then they need a sign-in on /admin/login: CONSOLE_EMAIL (default paras@ziphire.in) + CONSOLE_PASSWORD
// (src/lib/console-auth.ts). Pages without it go to the sign-in page; the Admin API answers 401.
// These pages show investors' names, PANs, phones and emails and can place sandbox orders, so they are never left open.
// (Next 16 "proxy" = the old middleware: https://nextjs.org/docs/app/api-reference/file-conventions/proxy)

const isSandbox = () => process.env.FP_SANDBOX === 'true' || (process.env.FP_BASE_URL ?? '').includes('://s.finprim.com')
const SIGN_IN = ['/admin/login', '/api/admin/login'] // the way in, so always reachable

export function proxy(request: NextRequest) {
  if (process.env.NODE_ENV !== 'production') return NextResponse.next()
  if (!process.env.CONSOLE_PASSWORD || !isSandbox()) return new NextResponse('Not found', { status: 404 })
  const path = request.nextUrl.pathname
  if (SIGN_IN.includes(path) || consoleTokenOk(request.cookies.get(CONSOLE_COOKIE)?.value)) return NextResponse.next()
  if (path.startsWith('/api/')) {
    return NextResponse.json({ error: { code: 'sign_in_required', message: 'Sign in on /admin/login first' } }, { status: 401 })
  }
  const to = new URL('/admin/login', request.url)
  to.searchParams.set('next', path + request.nextUrl.search)
  return NextResponse.redirect(to)
}

export const config = {
  matcher: ['/admin/:path*', '/api/admin/:path*', '/knowledge/:path*'],
}
