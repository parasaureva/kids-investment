import crypto from 'node:crypto'
import { appDb } from './db'
import { env, isProduction, testLoginCode } from './env'
import { ApiError } from './http'

/** An Indian mobile number: 10 digits starting with 6, 7, 8 or 9 (test login too). */
export const PHONE_ERROR = 'Enter a valid 10-digit mobile number starting with 6, 7, 8 or 9'
export function isValidPhone(phone: string): boolean {
  return /^[6-9]\d{9}$/.test(phone)
}

export const OTP_LENGTH = 6
export const OTP_TTL_MS = 5 * 60 * 1000 // valid for 5 minutes
export const MAX_VERIFY_ATTEMPTS = 5
const RESEND_COOLDOWN_MS = 30 * 1000
const MAX_SENDS_PER_WINDOW = 5
const SEND_WINDOW_MS = 15 * 60 * 1000

/** Cryptographically random 6-digit code. */
export function generateOtp(): string {
  return crypto.randomInt(0, 10 ** OTP_LENGTH).toString().padStart(OTP_LENGTH, '0')
}

/** Keyed hash: a 6-digit code has only a million values, so a plain hash would be trivial to reverse. */
export function hashOtp(code: string): string {
  return crypto.createHmac('sha256', env('OTP_SECRET')).update(code).digest('hex')
}

function matches(code: string, storedHash: string): boolean {
  const a = Buffer.from(hashOtp(code), 'hex')
  const b = Buffer.from(storedHash, 'hex')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/**
 * Sends the SMS. For now the code is only printed to the server log (no SMS provider yet).
 * Swap this function for MSG91 / Twilio / Fast2SMS later; the SMS text must use a DLT-registered template in India.
 * For Android auto-read (SMS User Consent API) nothing special is needed in the text; for the SMS Retriever API
 * or web autofill (WebOTP), append the app hash / `@your-domain #123456` line.
 */
async function deliver(phone: string, code: string) {
  if (isProduction()) throw new ApiError(503, 'sms_not_configured', 'SMS sending is not set up yet')
  console.log(`\n[OTP] +91 ${phone} → ${code}  (valid ${OTP_TTL_MS / 60000} min)\n`)
}

/** What an OTP is for: logging in, or the investor's consent to one order (SEBI two-factor consent). */
export type OtpPurpose = 'login' | 'order_consent'

export async function sendOtp(phone: string, ip: string | null, purpose: OtpPurpose = 'login') {
  const db = await appDb()
  const otps = db.collection('otp_requests')
  const now = Date.now()

  const recent = await otps.find({ phone, created_at: { $gte: new Date(now - SEND_WINDOW_MS) } }).sort({ created_at: -1 }).toArray()
  if (recent[0] && now - recent[0].created_at.getTime() < RESEND_COOLDOWN_MS) {
    throw new ApiError(429, 'otp_cooldown', 'Please wait a few seconds before asking for another OTP')
  }
  if (recent.length >= MAX_SENDS_PER_WINDOW) {
    throw new ApiError(429, 'otp_limit', 'Too many OTPs requested. Try again in 15 minutes')
  }

  // Test login (on until SMS_PROVIDER is set): the fixed code 123456, and no SMS.
  const test = testLoginCode()
  const code = test ?? generateOtp()
  await otps.insertOne({
    phone, otp_hash: hashOtp(code), purpose, expires_at: new Date(now + OTP_TTL_MS),
    attempts: 0, verified_at: null, ip, created_at: new Date(now),
  })
  if (!test) await deliver(phone, code)
  return { expires_in_seconds: OTP_TTL_MS / 1000, ...(test ? { test_login: true } : {}) }
}

/** Checks the latest unused OTP for the phone. Attempts are claimed atomically before comparing. */
export async function verifyOtp(phone: string, code: string, purpose: OtpPurpose = 'login') {
  const otps = (await appDb()).collection('otp_requests')
  const latest = await otps.findOne(
    { phone, purpose, verified_at: null, expires_at: { $gt: new Date() } },
    { sort: { created_at: -1 } },
  )
  if (!latest) throw new ApiError(400, 'otp_expired', 'OTP expired or not requested. Ask for a new one')

  const claimed = await otps.findOneAndUpdate(
    { _id: latest._id, attempts: { $lt: MAX_VERIFY_ATTEMPTS } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  )
  if (!claimed) throw new ApiError(429, 'otp_attempts_exceeded', 'Too many wrong attempts. Ask for a new OTP')
  if (!matches(code, latest.otp_hash)) {
    throw new ApiError(400, 'otp_incorrect', 'Incorrect OTP', { attempts_left: MAX_VERIFY_ATTEMPTS - claimed.attempts })
  }
  await otps.updateOne({ _id: latest._id }, { $set: { verified_at: new Date() } })
}
