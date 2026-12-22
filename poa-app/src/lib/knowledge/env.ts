import type { EnvVar } from './types'

// Every setting the app reads, for the Knowledge tab's "Env variables" section (/knowledge/env).
// Values never go here (or anywhere in the code): they live in .env.local (your Mac) and in Vercel → Settings →
// Environment Variables (the deployed site). `npm run docs:check` lists variables the code reads that have no entry.
// Variables the code reads but nobody needs to set (defaults, set by Vercel, script-only) are in NOT_LISTED below,
// not on the tab.
// need: required = the app does not work without it · optional = has a default or switches something on ·
//       deploy = only on Vercel · ondc = only for ONDC orders (not used yet)

const v = (name: string, group: string, need: EnvVar['need'], purpose: string, more: Partial<EnvVar> = {}): EnvVar => ({ name, group, need, purpose, ...more })

export const ENV_GROUPS = ['Databases', 'Surplo fund list (read-only)', 'Cybrilla POA', 'FinPrim', 'App & secrets',
  'Login', 'Console & cron', 'ONDC orders'] as const

/** A note shown above a group's table. */
export const ENV_GROUP_NOTES: Partial<Record<(typeof ENV_GROUPS)[number], string>> = {
  'ONDC orders': 'Ordering uses FinPrim’s APIs today, not ONDC: lumpsum orders, SIPs and mandates all go through FinPrim, so most of these aren’t set yet and the app works without them. They are kept for ordering over ONDC (POA as the seller app). The keys are already made (`node scripts/ondc-keys.mjs`) and are on Vercel; the rest are filled in once we register with ONDC and Cybrilla sends POA’s BPP details.',
}

export const ENV_VARS: EnvVar[] = [
  // Databases
  v('MONGODB_URI', 'Databases', 'required', 'MongoDB Atlas connection for all of the app’s own databases: poa_user_data, poa_app, poa_references, poa_reports (the names are fixed in the code, nothing else to set)', { example: 'mongodb+srv://<user>:<password>@<cluster>.mongodb.net/', source: 'MongoDB Atlas → Connect', secret: true }),

  // Surplo
  v('FUNDS_MONGODB_URI', 'Surplo fund list (read-only)', 'required', 'Surplo’s Treasury server: scheme_masters.scheme_master (which funds exist, cut-off times)', { example: 'mongodb://<user>:<password>@<surplo-host>:27018/', source: 'surplo/app/.env → MONGODB_URI', secret: true }),
  v('FUNDS_TLS_CA_FILE', 'Surplo fund list (read-only)', 'required', 'Surplo’s certificate. The server’s certificate is self-signed, so the connection fails without it. On your Mac: FUNDS_TLS_CA_FILE = the path to the .crt file. On Vercel (no files): FUNDS_TLS_CA = the certificate’s text. Set one of the two, not both', { alt: 'FUNDS_TLS_CA', example: 'Mac: /…/surplo/app/certs/surplo-mongo-ca.crt · Vercel: "-----BEGIN CERTIFICATE-----\\n…"', source: 'The file: surplo/app/certs. For Vercel, scripts/vercel-env.mjs turns the file into text' }),

  // POA
  v('POA_AUTH_URL', 'Cybrilla POA', 'required', 'Token URL for the POA partner client (KYC check, KYC form, bank check, Lookup APIs)', { example: 'https://s.finprim.com/v2/auth/cybrillarta/token' }),
  v('POA_BASE_URL', 'Cybrilla POA', 'required', 'POA API host (sandbox)', { example: 'https://s.finprim.com' }),
  v('POA_TENANT', 'Cybrilla POA', 'required', 'Sent as x-tenant-id', { example: 'cybrillarta' }),
  v('POA_CLIENT_ID', 'Cybrilla POA', 'required', 'POA partner client id (the main FinPrim keys get 403 on /poa/*)', { source: 'Cybrilla sandbox credentials (aureva-redesign/.env CYBRILLA_PREVERIFY_*)', secret: true }),
  v('POA_CLIENT_SECRET', 'Cybrilla POA', 'required', 'Its secret', { source: 'Cybrilla sandbox credentials', secret: true }),

  // FinPrim
  v('FP_BASE_URL', 'FinPrim', 'optional', 'FinPrim API host', { example: 'https://s.finprim.com' }),
  v('FP_TENANT', 'FinPrim', 'required', 'FinPrim tenant (token URL and x-tenant-id)', { example: 'aureva' }),
  v('FP_CLIENT_ID', 'FinPrim', 'required', 'FinPrim client id: investor profiles, bank accounts, investment accounts, orders, SIPs, mandates, funds', { source: 'Cybrilla sandbox credentials (Aureva Wealth)', secret: true }),
  v('FP_CLIENT_SECRET', 'FinPrim', 'required', 'Its secret', { source: 'Cybrilla sandbox credentials', secret: true }),
  v('FP_SANDBOX', 'FinPrim', 'optional', 'true = sandbox: enables the simulate buttons, the lookup simulator, and /admin and /knowledge on the deployed site (with CONSOLE_PASSWORD)', { example: 'true' }),


  // App
  v('APP_BASE_URL', 'App & secrets', 'required', 'Where the app is reachable: DigiLocker / e-sign return URLs, ONDC terms link', { example: 'http://localhost:3000 (Vercel: https://<project>.vercel.app)' }),
  v('OTP_SECRET', 'App & secrets', 'required', 'Key for hashing OTPs (only the HMAC is stored)', { source: 'openssl rand -base64 32', secret: true }),
  v('DATA_ENCRYPTION_KEY', 'App & secrets', 'required', 'AES-256-GCM key: bank account numbers and fetched lookup details are stored encrypted with it. Never change it once data exists', { source: 'openssl rand -base64 32', secret: true }),

  // Login
  v('SMS_PROVIDER', 'Login', 'optional', 'Set (e.g. msg91) once real SMS works: turns test login off. Unset = every number logs in with the test OTP', { example: 'msg91' }),

  // Console & cron
  v('CONSOLE_PASSWORD', 'Console & cron', 'deploy', 'Password for /admin and /knowledge on the deployed sandbox site, entered with CONSOLE_EMAIL on /admin/login. Without it (or CONSOLE_EMAIL) they are 404 there. Changing it signs everyone out', { secret: true, source: 'Choose one; share with the team' }),
  v('CONSOLE_EMAIL', 'Console & cron', 'deploy', 'Email for the /admin/login sign-in (any case). Read only from here, so it can be changed in Vercel without a code change. Without it (or CONSOLE_PASSWORD) /admin and /knowledge are 404 on the deployed site. Changing it signs everyone out', { example: 'paras@ziphire.in', source: 'The person who signs in' }),
  v('CRON_SECRET', 'Console & cron', 'deploy', 'Vercel cron sends it as Bearer; the nightly fund check refuses every call without it', { source: 'openssl rand -base64 32', secret: true }),


  // ONDC (not used for ordering today: see ENV_GROUP_NOTES)
  v('ONDC_SUBSCRIBER_ID', 'ONDC orders', 'ondc', 'Our public domain (must serve /ondc-site-verification.html)', { example: 'invest.example.com' }),
  v('ONDC_BAP_URI', 'ONDC orders', 'ondc', 'Where POA sends its callbacks', { example: 'https://invest.example.com/ondc' }),
  v('ONDC_BPP_ID', 'ONDC orders', 'ondc', 'POA’s subscriber id', { source: 'Cybrilla, after the Service Enablement Form' }),
  v('ONDC_BPP_URI', 'ONDC orders', 'ondc', 'POA’s ONDC endpoint', { source: 'Cybrilla' }),
  v('ONDC_ARN', 'ONDC orders', 'ondc', 'Our AMFI distributor code', { example: 'ARN-12345' }),
  v('ONDC_EUIN', 'ONDC orders', 'ondc', 'Employee code of the advisor (optional for execution-only orders)', { example: 'E123456' }),
  v('ONDC_SIGNING_PRIVATE_KEY', 'ONDC orders', 'ondc', 'Ed25519 key that signs our ONDC requests', { source: 'node scripts/ondc-keys.mjs', secret: true }),
  v('ONDC_SIGNING_PUBLIC_KEY', 'ONDC orders', 'ondc', 'Its public half, registered with ONDC (the app itself doesn’t read it)', { source: 'node scripts/ondc-keys.mjs' }),
  v('ONDC_ENCRYPTION_PRIVATE_KEY', 'ONDC orders', 'ondc', 'X25519 key that answers the registry’s challenge (/ondc/on_subscribe)', { source: 'node scripts/ondc-keys.mjs', secret: true }),
  v('ONDC_ENCRYPTION_PUBLIC_KEY', 'ONDC orders', 'ondc', 'Its public half, registered with ONDC (the app itself doesn’t read it)', { source: 'node scripts/ondc-keys.mjs' }),
  v('ONDC_UNIQUE_KEY_ID', 'ONDC orders', 'ondc', 'Id of our key pair in the registry', { source: 'node scripts/ondc-keys.mjs' }),
  v('ONDC_REQUEST_ID', 'ONDC orders', 'ondc', 'Request id used when subscribing; signed on /ondc-site-verification.html', { source: 'node scripts/ondc-keys.mjs' }),
  v('ONDC_REGISTRY_URL', 'ONDC orders', 'optional', 'ONDC registry. Default: pre-prod', { example: 'https://preprod.registry.ondc.org' }),
  v('ONDC_REGISTRY_ENCRYPTION_PUBLIC_KEY', 'ONDC orders', 'optional', 'Registry’s X25519 key for on_subscribe. Default: the pre-prod key', { source: 'ONDC onboarding page, step 6' }),
  v('ONDC_ARN_TYPE', 'ONDC orders', 'optional', 'ARN or RIA. Default: ARN', { example: 'ARN' }),
  v('ONDC_GATEWAY_URI', 'ONDC orders', 'optional', 'Gateway for /search when no BPP is known yet. Default: none'),
  v('ONDC_TTL', 'ONDC orders', 'optional', 'Message time-to-live. Default: PT30S', { example: 'PT30S' }),
  v('ONDC_STATIC_TERMS_URL', 'ONDC orders', 'optional', 'Our terms page sent in ONDC messages. Default: <APP_BASE_URL>/terms'),
  v('ONDC_TRUSTED_KEYS', 'ONDC orders', 'optional', 'JSON { "<subscriber>|<key id>": "<public key>" } trusted without a registry lookup. Default: none'),
  v('ONDC_VERIFY_SIGNATURES', 'ONDC orders', 'optional', 'false accepts unsigned callbacks in development; always checked in production', { example: 'true' }),
]

// Read by the code, but left off the tab: nothing to set. npm run docs:check accepts these names.
export const NOT_LISTED: Record<string, string> = {
  APP_DB: 'Database name; all poa_* databases are on MONGODB_URI and the code defaults to poa_app',
  USER_DATA_DB: 'Database name on MONGODB_URI; default poa_user_data',
  REFERENCES_DB: 'Database name on MONGODB_URI; default poa_references',
  REPORTS_DB: 'Database name on MONGODB_URI; default poa_reports',
  FUNDS_DB: 'Database name on FUNDS_MONGODB_URI; default scheme_masters',
  POA_LOOKUP_AUTH_URL: 'Only the unlinked /lookups tester (to be deleted)',
  POA_LOOKUP_BASE_URL: 'Only the unlinked /lookups tester (to be deleted)',
  POA_LOOKUP_CLIENT_ID: 'Only the unlinked /lookups tester (to be deleted)',
  POA_LOOKUP_CLIENT_SECRET: 'Only the unlinked /lookups tester (to be deleted)',
  TEST_LOGIN_CODE: 'Test OTP override; default 123456',
  NODE_ENV: 'Set by Next.js',
  VERCEL_ENV: 'Set by Vercel',
  VERCEL_PROJECT_PRODUCTION_URL: 'Set by Vercel',
  VERCEL_TOKEN: 'Only for scripts/vercel-env.mjs, not the app',
  VERCEL_BIN: 'Only for scripts/vercel-env.mjs, not the app',
  MFDATA_MONGODB_URI: 'Surplo’s central server (mf_data, fund_details): the app doesn’t read it. Only scripts/build-temp-isin.mjs and the unused old ONDC order code (createLumpsum in src/lib/orders.ts) do',
  MFDATA_TLS_CA_FILE: 'Certificate for MFDATA_MONGODB_URI: same as above, not used by the app',
  MFDATA_TLS_CA: 'Certificate for MFDATA_MONGODB_URI: same as above, not used by the app',
  ADMIN_TOKEN: 'Only guards POST /api/catalog/sync (ONDC catalog), which nothing calls. Unset in production = that route refuses every call, which is what we want',
}
