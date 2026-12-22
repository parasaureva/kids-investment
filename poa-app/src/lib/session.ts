import crypto from 'node:crypto'
import { cookies } from 'next/headers'
import { ObjectId, type WithId, type Document } from 'mongodb'
import { userDataDb } from './db'
import { env, isProduction } from './env'
import { ApiError } from './http'

// Login sessions without a table: the cookie holds "<user id>.<expiry>.<signature>", signed with an HMAC of
// OTP_SECRET, so it can't be made up or changed. Nothing is stored in the database.
// Logout clears the cookie on that device. To log everyone out, change OTP_SECRET (it also voids pending OTPs).

const COOKIE = 'poa_session'
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30 // 30 days

const sign = (payload: string) =>
  crypto.createHmac('sha256', env('OTP_SECRET')).update(`session:${payload}`).digest('base64url')

/** Sets the signed session cookie for this user. */
export async function startSession(userId: ObjectId) {
  const payload = `${userId.toHexString()}.${Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS}`
  ;(await cookies()).set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true, secure: isProduction(), sameSite: 'lax', path: '/', maxAge: MAX_AGE_SECONDS,
  })
}

export async function endSession() {
  (await cookies()).delete(COOKIE)
}

/** The user id in a valid, unexpired cookie, else null. */
function userIdFrom(cookie: string | undefined): ObjectId | null {
  const [id, exp, sig] = cookie?.split('.') ?? []
  if (!id || !exp || !sig || !ObjectId.isValid(id)) return null
  const want = Buffer.from(sign(`${id}.${exp}`))
  const got = Buffer.from(sig)
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null
  if (Number(exp) * 1000 < Date.now()) return null
  return new ObjectId(id)
}

/** The logged-in user, or a 401. Use at the top of every protected route. */
export async function requireUser(): Promise<WithId<Document>> {
  const raw = (await cookies()).get(COOKIE)?.value
  if (!raw) throw new ApiError(401, 'not_logged_in', 'Log in with your mobile number first')
  const userId = userIdFrom(raw)
  if (!userId) throw new ApiError(401, 'session_expired', 'Your session expired. Log in again')
  const user = await (await userDataDb()).collection('users').findOne({ _id: userId })
  if (!user) throw new ApiError(401, 'user_not_found', 'Log in again')
  return user
}
