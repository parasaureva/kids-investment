import { envOr } from './env'
import { ApiError } from './http'

// Cybrilla POA additional APIs use a separate OAuth client from the transaction APIs.
// Sandbox auth is hosted at s.finprim.com; the lookup APIs are hosted at api.sandbox.cybrilla.com.
let tokenCache: { value: string; expiresAt: number } | null = null

async function accessToken() {
  if (tokenCache && Date.now() < tokenCache.expiresAt - 30_000) return tokenCache.value

  const clientId = process.env.POA_LOOKUP_CLIENT_ID
  const clientSecret = process.env.POA_LOOKUP_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new ApiError(503, 'lookup_not_configured', 'Cybrilla lookup API credentials are not configured')
  }

  const url = envOr('POA_LOOKUP_AUTH_URL', 'https://s.finprim.com/v2/auth/cybrillarta/token')
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
      cache: 'no-store', signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new ApiError(502, 'lookup_auth_unavailable', 'Could not reach Cybrilla lookup authentication')
  }

  const data = await response.json().catch(() => ({})) as { access_token?: string; expires_in?: number }
  if (!response.ok || !data.access_token) {
    throw new ApiError(502, 'lookup_auth_failed', `Cybrilla lookup authentication failed (HTTP ${response.status})`)
  }
  tokenCache = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 1800) * 1000 }
  return tokenCache.value
}

export async function poaLookup<T>(method: 'POST' | 'GET', path: string, body?: unknown): Promise<T> {
  const base = envOr('POA_LOOKUP_BASE_URL', 'https://api.sandbox.cybrilla.com').replace(/\/+$/, '')
  let response: Response
  try {
    response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${await accessToken()}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store', signal: AbortSignal.timeout(20_000),
    })
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError(502, 'lookup_unavailable', 'Could not reach the Cybrilla lookup service')
  }

  const text = await response.text()
  let data: unknown
  try { data = text ? JSON.parse(text) : null } catch { data = { message: text.slice(0, 300) } }
  if (!response.ok) {
    const message = (data as { error?: { message?: string }; message?: string } | null)?.error?.message
      ?? (data as { message?: string } | null)?.message
      ?? `Cybrilla lookup returned HTTP ${response.status}`
    throw new ApiError(502, 'lookup_upstream_error', message)
  }
  return data as T
}
