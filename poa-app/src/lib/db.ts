import { existsSync } from 'node:fs'
import { MongoClient, type Db, type MongoClientOptions } from 'mongodb'
import { env, envOr } from './env'

// One cached client per connection string, kept on globalThis so dev hot-reloads don't open new pools.
const g = globalThis as unknown as { __mongo?: Map<string, Promise<MongoClient>> }
g.__mongo ??= new Map()

/** Passwords containing a literal '@' must be percent-encoded (same fix as surplo's connect2.ts). */
function fixMongoUri(uri: string): string {
  const m = uri.match(/^(mongodb(?:\+srv)?:\/\/)([^:@]+):([\s\S]+)@([^@][\s\S]*)$/)
  if (!m || !m[3].includes('@')) return uri
  return `${m[1]}${m[2]}:${encodeURIComponent(m[3])}@${m[4]}`
}

function client(uri: string, options: MongoClientOptions = {}): Promise<MongoClient> {
  let c = g.__mongo!.get(uri)
  if (!c) {
    c = new MongoClient(fixMongoUri(uri), { serverSelectionTimeoutMS: 15_000, ...options }).connect()
    c.catch(() => g.__mongo!.delete(uri)) // retry on the next request if the first connect failed
    g.__mongo!.set(uri, c)
  }
  return c
}

/**
 * TLS with a private CA, as surplo's servers require. Locally: a file path in FUNDS_TLS_CA_FILE / MFDATA_TLS_CA_FILE.
 * On a host with no such file (Vercel): the certificate's text in FUNDS_TLS_CA / MFDATA_TLS_CA.
 */
const tlsWith = (caFileVar: string): MongoClientOptions => {
  const file = process.env[caFileVar]
  if (file && existsSync(file)) return { tls: true, tlsCAFile: file }
  const pem = process.env[caFileVar.replace(/_FILE$/, '')]?.replace(/\\n/g, '\n')
  return pem ? { tls: true, ca: pem } : {}
}

/** `poa_app`: otp_requests, sessions, orders, FinPrim orders / payments / SIPs / mandates (fp_*), poa_api_logs, cron_state. */
export async function appDb(): Promise<Db> {
  return (await client(env('MONGODB_URI'))).db(envOr('APP_DB', 'poa_app'))
}

/**
 * `poa_user_data`: the investor's details: users, consents, lookups, pre_verifications (KYC checks), kyc_details (KYC forms),
 * bank_accounts (the app's and FinPrim's copy of each account in one document),
 * investor_profiles, email_addresses, phone_numbers, addresses, related_parties (nominees) and investment_accounts from FinPrim.
 */
export async function userDataDb(): Promise<Db> {
  return (await client(env('MONGODB_URI'))).db(envOr('USER_DATA_DB', 'poa_user_data'))
}

/** `poa_references`: the ref_* tables built from the POA docs (dropdowns + validation). */
export async function referencesDb(): Promise<Db> {
  return (await client(env('MONGODB_URI'))).db(envOr('REFERENCES_DB', 'poa_references'))
}

/** `poa_reports`: FinPrim "Other Reports" rows (fp_report_*), one collection per report. See src/lib/fp/reports.ts. */
export async function reportsDb(): Promise<Db> {
  return (await client(env('MONGODB_URI'))).db(envOr('REPORTS_DB', 'poa_reports'))
}

// ── Surplo's mutual fund data. READ-ONLY: this app never writes to these databases. ─────────────────

/** surplo MONGODB_URI → `scheme_masters` (scheme_master: purchasable flag, min amounts, SIP/SWP/STP flags, cut-off). */
export async function fundsDb(): Promise<Db> {
  return (await client(env('FUNDS_MONGODB_URI'), { ...tlsWith('FUNDS_TLS_CA_FILE'), family: 4 })).db(envOr('FUNDS_DB', 'scheme_masters'))
}

/** surplo MONGODB2_URI → `mf_data` (amfi_data = curated fund list with returns; nav_data = daily NAVs). */
export async function mfDataDb(): Promise<Db> {
  return (await client(env('MFDATA_MONGODB_URI'), { ...tlsWith('MFDATA_TLS_CA_FILE'), retryWrites: false })).db('mf_data')
}

/** surplo MONGODB2_URI → `fund_details` (scheme_details: AUM, expense ratio, risk, rating, managers, exit load). */
export async function fundDetailsDb(): Promise<Db> {
  return (await client(env('MFDATA_MONGODB_URI'), { ...tlsWith('MFDATA_TLS_CA_FILE'), retryWrites: false })).db('fund_details')
}
