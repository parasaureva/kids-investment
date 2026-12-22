import type { ObjectId } from 'mongodb'
import { appDb } from './db'
import { env, envOr } from './env'
import { ApiError } from './http'
import { mask } from './poa'

// Client for FinPrim (Fintech Primitives, Cybrilla's partner API for the Cybrilla POA gateway).
// https://fintechprimitives.com/docs/api/cybrillapoa/
//   Token:  POST {FP_BASE_URL}/v2/auth/{FP_TENANT}/token  (client credentials, valid 30 min)
//   Calls:  {FP_BASE_URL}/v2/…, /api/pg/…, /api/oms/…, /api/onb/…  with `Authorization: Bearer` + `x-tenant-id`
// Every call is logged (masked) to `poa_api_logs` with service "finprim".

let cached: { token: string; expiresAt: number } | null = null

async function token(): Promise<string> {
  if (cached && Date.now() < cached.expiresAt - 60_000) return cached.token
  const res = await fetch(`${base()}/v2/auth/${env('FP_TENANT')}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: env('FP_CLIENT_ID'), client_secret: env('FP_CLIENT_SECRET'), grant_type: 'client_credentials' }),
    signal: AbortSignal.timeout(20_000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.access_token) throw new ApiError(502, 'finprim_login_failed', `Could not log in to FinPrim (HTTP ${res.status})`)
  cached = { token: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 1800) * 1000 }
  return cached.token
}

const base = () => envOr('FP_BASE_URL', 'https://s.finprim.com').replace(/\/+$/, '')
export const isFpSandbox = () => process.env.FP_SANDBOX === 'true' || base().includes('://s.finprim.com')

/** FinPrim's rate-limit headers on a response (x-ratelimit-*, retry-after), when it sent them. */
export type RateLimit = { perSecond: number | null; perMinute: number | null; leftSecond: number | null; leftMinute: number | null; retryAfter: number | null }
export type FpResult = { status: number; data: unknown; ms: number; url: string; rateLimit: RateLimit }

/**
 * Calls FinPrim and returns the raw status + body (never throws for FinPrim's own 4xx/5xx, so a
 * caller can show them, e.g. Admin → Reports). Network / login failures throw ApiError.
 */
export async function fpRaw(method: string, path: string,
  opts: { json?: unknown; form?: FormData; query?: Record<string, string>; userId?: ObjectId | null; logOnly?: (status: number) => boolean } = {}): Promise<FpResult> {
  const qs = opts.query && Object.keys(opts.query).length ? `?${new URLSearchParams(opts.query)}` : ''
  const url = `${base()}${path}${path.includes('?') && qs ? qs.replace('?', '&') : qs}`
  const headers: Record<string, string> = { Authorization: `Bearer ${await token()}`, 'x-tenant-id': env('FP_TENANT'), Accept: 'application/json' }
  let body: BodyInit | undefined
  if (opts.form) body = opts.form
  else if (opts.json !== undefined && method !== 'GET') { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json) }

  const started = Date.now()
  let status = 0
  let data: unknown = null
  let error: string | null = null
  const rateLimit: RateLimit = { perSecond: null, perMinute: null, leftSecond: null, leftMinute: null, retryAfter: null }
  try {
    const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(45_000) })
    status = res.status
    const h = (k: string) => { const v = res.headers.get(k); return v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v) }
    Object.assign(rateLimit, { perSecond: h('x-ratelimit-limit-second'), perMinute: h('x-ratelimit-limit-minute'),
      leftSecond: h('x-ratelimit-remaining-second'), leftMinute: h('x-ratelimit-remaining-minute'), retryAfter: h('retry-after') })
    const text = await res.text()
    try { data = text ? JSON.parse(text) : null } catch { data = text }
    if (res.status === 401) cached = null
  } catch (e) {
    error = (e as Error).message
  }
  const ms = Date.now() - started

  // logOnly: bulk jobs (the fund sync) log only the calls that went wrong, not thousands of routine lookups.
  if (!opts.logOnly || error || opts.logOnly(status)) try {
    await (await appDb()).collection('poa_api_logs').insertOne({
      service: 'finprim', user_id: opts.userId ?? null, method, path: `fp:${path}${qs}`,
      http_status: status || null, duration_ms: ms,
      request: opts.form ? '(file upload)' : mask(opts.json ?? null), response: mask(data), error, created_at: new Date(),
    })
  } catch (e) {
    console.error('[finprim] could not write log', e)
  }

  if (error) throw new ApiError(502, 'finprim_unavailable', `FinPrim is not reachable: ${error}`)
  return { status, data, ms, url: url.replace(base(), ''), rateLimit }
}

/** Same as fpRaw but throws on non-2xx, with FinPrim's message. For app code. */
export async function fp<T = unknown>(method: string, path: string, opts: Parameters<typeof fpRaw>[2] = {}): Promise<T> {
  const r = await fpRaw(method, path, opts)
  if (r.status >= 200 && r.status < 300) return r.data as T
  const msg = (r.data as { error?: { message?: string }; message?: string } | null)?.error?.message
    ?? (r.data as { message?: string } | null)?.message ?? `FinPrim returned HTTP ${r.status}`
  if (r.status === 429) throw new ApiError(429, 'finprim_rate_limited', 'Too many requests to FinPrim. Try again shortly.')
  if (r.status >= 500 || r.status === 401 || r.status === 403) throw new ApiError(502, 'finprim_unavailable', msg)
  throw new ApiError(400, 'finprim_rejected', msg, r.data)
}
