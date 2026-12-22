/** Reads a required environment variable at call time (not import time), so `next build` works without a .env. */
export function env(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set. Add it to .env.local (see .env.example).`)
  return value
}

export function envOr(name: string, fallback: string): string {
  return process.env[name] || fallback
}

export const isProduction = () => process.env.NODE_ENV === 'production'

// ── Test switches for a deployed sandbox build (e.g. Vercel). Each works only against the FinPrim / POA sandbox. ──
/** The sandbox: FP_SANDBOX=true or FinPrim's sandbox host. */
export const isSandbox = () => process.env.FP_SANDBOX === 'true' || (process.env.FP_BASE_URL ?? '').includes('://s.finprim.com')

/** Fixed OTP used until an SMS provider is wired up. */
export const DEFAULT_TEST_LOGIN_CODE = '123456'

/**
 * Test login: every Indian mobile number (starting 6–9) is accepted, its OTP is this fixed code and no SMS is sent.
 * ON by default (code 123456, or TEST_LOGIN_CODE if set) until an SMS provider is added: set SMS_PROVIDER
 * (e.g. msg91) once `deliver()` in lib/otp.ts really sends SMS, and this switches off by itself.
 */
export function testLoginCode(): string | null {
  if (process.env.SMS_PROVIDER?.trim()) return null
  const code = process.env.TEST_LOGIN_CODE?.trim()
  return code && /^\d{6}$/.test(code) ? code : DEFAULT_TEST_LOGIN_CODE
}

/** The Admin pages (/admin, /api/admin) and Knowledge tab: always in development; in production only with CONSOLE_EMAIL and CONSOLE_PASSWORD set (sandbox only), after that sign-in (src/proxy.ts). */
export const consoleOpen = () => !isProduction() || (!!process.env.CONSOLE_EMAIL?.trim() && !!process.env.CONSOLE_PASSWORD && isSandbox())
