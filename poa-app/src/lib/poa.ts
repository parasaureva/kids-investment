import type { ObjectId } from 'mongodb'
import { appDb } from './db'
import { env } from './env'
import { ApiError } from './http'

// Client for the Cybrilla POA REST APIs (https://poa.cybrilla.com/docs/additional-apis).
//   Token:  POST {POA_AUTH_URL}  (…/v2/auth/cybrillarta/token, OAuth2 client credentials)
//   Calls:  {POA_BASE_URL}/poa/pre_verifications, /poa/kyc_forms, /poa/files, …  with `Authorization: Bearer <token>`
//           and `x-tenant-id: {POA_TENANT}` when set

let cached: { token: string; expiresAt: number } | null = null

/** Partner token, reused until 60 s before it expires. https://poa.cybrilla.com/docs/additional-apis/authn */
async function token(): Promise<string> {
  if (cached && Date.now() < cached.expiresAt - 60_000) return cached.token
  const res = await fetch(env('POA_AUTH_URL'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      client_id: env('POA_CLIENT_ID'),
      client_secret: env('POA_CLIENT_SECRET'),
      grant_type: 'client_credentials',
    }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) {
    throw new ApiError(502, 'poa_login_failed', `Could not log in to POA (HTTP ${res.status})`)
  }
  cached = { token: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 300) * 1000 }
  return cached.token
}

// ── masking for the log: never store full PAN, account numbers, phone numbers or emails ──────────────
const PAN = /\b([A-Z]{3})[A-Z]{2}[0-9]{4}([A-Z])\b/g
const LONG_DIGITS = /\b\d{6,18}(\d{4})\b/g
const EMAIL = /\b([A-Za-z0-9])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g
export function mask(value: unknown): unknown {
  if (value === undefined || value === null) return null
  if (typeof value === 'string') {
    return value
      .replace(PAN, '$1XX****$2')
      .replace(LONG_DIGITS, '******$1')
      .replace(EMAIL, '$1***@$2')
  }
  if (Array.isArray(value)) return value.map(mask)
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mask(item)]))
  }
  // Keep numbers and booleans typed. Redacting digits inside serialized JSON can turn
  // decimal coordinates into invalid JSON and make otherwise successful calls fail to log.
  return value
}

type Options = {
  json?: unknown; form?: FormData; userId?: ObjectId | null
  /** Keys whose values never reach poa_api_logs (replaced by "[redacted]"), e.g. a lookup's fetched `data`. */
  redact?: string[]
}

/** A copy of `value` with every key in `keys` (at any depth) replaced by "[redacted]". */
function redacted(value: unknown, keys: string[]): unknown {
  if (Array.isArray(value)) return value.map((v) => redacted(v, keys))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, keys.includes(k) && v !== null ? '[redacted]' : redacted(v, keys)]))
  }
  return value
}

/** Calls POA, logs the call (masked) to `poa_api_logs`, and returns the parsed JSON body. Non-2xx → ApiError. */
export async function poa<T = Record<string, unknown>>(method: 'GET' | 'POST' | 'PATCH', path: string, opts: Options = {}): Promise<T> {
  const started = Date.now()
  const headers: Record<string, string> = { Authorization: `Bearer ${await token()}`, Accept: 'application/json' }
  // Cybrilla's sandbox serves the partner (cybrillarta) keys on s.finprim.com and needs the tenant header.
  if (process.env.POA_TENANT) headers['x-tenant-id'] = process.env.POA_TENANT
  let body: BodyInit | undefined
  if (opts.form) body = opts.form // fetch sets the multipart boundary itself
  else if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.json)
  }

  let status: number | null = null
  let data: unknown = null
  let error: string | null = null
  try {
    const res = await fetch(`${env('POA_BASE_URL').replace(/\/$/, '')}${path}`, { method, headers, body })
    status = res.status
    const text = await res.text()
    try { data = text ? JSON.parse(text) : null } catch { data = { raw: text.slice(0, 500) } }
    if (!res.ok) {
      const poaError = (data as { error?: { message?: string; errors?: unknown } })?.error
      error = poaError?.message || `HTTP ${res.status}`
      if (res.status === 401 || res.status === 403) cached = null
      if (res.status === 429) throw new ApiError(429, 'poa_rate_limited', 'Too many requests to POA. Try again in a few seconds')
      // 4xx from bad input → 400 for our caller; POA down or our keys refused (401/403/5xx) → 502.
      const upstream = res.status >= 500 || res.status === 401 || res.status === 403
      throw new ApiError(upstream ? 502 : 400, upstream ? 'poa_unavailable' : 'poa_rejected',
        `POA: ${error}`, poaError?.errors)
    }
    return data as T
  } catch (e) {
    if (!(e instanceof ApiError)) {
      error = (e as Error).message
      throw new ApiError(502, 'poa_unreachable', 'Could not reach POA')
    }
    throw e
  } finally {
    // Logging must never break the request.
    appDb().then((db) => db.collection('poa_api_logs').insertOne({
      user_id: opts.userId ?? null, method, path: path.replace(/\/(pv|kycf|file|cdl|bal)_[A-Za-z0-9]+/g, '/$1_…'),
      http_status: status, duration_ms: Date.now() - started,
      request: opts.form ? { form_data: [...opts.form.keys()] } : mask(redacted(opts.json, opts.redact ?? [])),
      response: mask(redacted(data, opts.redact ?? [])),
      error, created_at: new Date(),
    })).catch((e) => console.error('poa_api_logs insert failed', e))
  }
}
