import { createHmac, timingSafeEqual } from 'node:crypto'

// Sign-in for the Admin pages (/admin, /api/admin) and the Knowledge tab (/knowledge) on the deployed sandbox site:
// an email and a password, checked against CONSOLE_EMAIL and CONSOLE_PASSWORD (both only from the environment, so they
// can be changed in Vercel without a code change). Without both, sign-in is off and the pages are 404 (src/proxy.ts).
// A correct sign-in sets the poa_console cookie for 12 hours: "<expiry>.<signature>", signed with OTP_SECRET plus the
// email and password, so changing either one signs everyone out. Nothing is stored in the database.
// Used by src/proxy.ts (checks the cookie) and /api/admin/login (signs in / out). Development needs no sign-in.

export const CONSOLE_COOKIE = 'poa_console'
export const CONSOLE_HOURS = 12

/** CONSOLE_EMAIL, lower-cased; '' when unset. */
export const consoleEmail = () => (process.env.CONSOLE_EMAIL ?? '').trim().toLowerCase()
/** Both settings are there, so a sign-in is possible. */
export const consoleConfigured = () => Boolean(consoleEmail() && process.env.CONSOLE_PASSWORD)

const sign = (exp: string) =>
  createHmac('sha256', `${process.env.OTP_SECRET ?? ''}|${consoleEmail()}|${process.env.CONSOLE_PASSWORD ?? ''}`)
    .update(`console:${exp}`).digest('base64url')

const same = (a: string, b: string) => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Email (any case) and password both right. False when CONSOLE_EMAIL or CONSOLE_PASSWORD isn't set. */
export function credentialsOk(email: string, password: string) {
  const want = process.env.CONSOLE_PASSWORD
  if (!want || !consoleEmail()) return false
  const emailOk = same(email.trim().toLowerCase(), consoleEmail())
  const passwordOk = same(password, want)
  return emailOk && passwordOk
}

/** A new cookie value, valid for CONSOLE_HOURS. */
export function consoleToken() {
  const exp = String(Date.now() + CONSOLE_HOURS * 3600_000)
  return `${exp}.${sign(exp)}`
}

/** The cookie is ours and not expired. */
export function consoleTokenOk(value: string | undefined) {
  if (!value || !consoleConfigured()) return false
  const [exp, sig] = value.split('.')
  if (!exp || !sig || !(Number(exp) > Date.now())) return false
  return same(sig, sign(exp))
}
