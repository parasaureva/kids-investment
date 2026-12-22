// The Knowledge tab's "Overview" section (/knowledge/overview).

export const INTRO = [
  'Aureva Wealth’s mutual-fund app. An investor signs up with a mobile number, gets KYC done through Cybrilla POA, gets an investment account on FinPrim and buys funds (lumpsum or SIP with UPI Autopay).',
  'Everything runs in the sandbox today (s.finprim.com). Real users need production credentials, a real SMS provider and the go-live items on the Status page.',
]

export const STACK: { name: string; what: string }[] = [
  { name: 'Next.js 16.5 (App Router) + React 19', what: 'Screens in src/app/<page>/page.tsx, API in src/app/api/**/route.ts. cacheComponents is on: server code that reads the request uses connection().' },
  { name: 'TypeScript + zod 4', what: 'Every request body is checked with a zod schema in the route file; errors come back as { error: { code, message, details } }.' },
  { name: 'MongoDB (driver 7)', what: 'Four databases of our own on Atlas, plus Surplo’s fund data read-only. See Databases.' },
  { name: 'Cybrilla POA', what: 'KYC check, KYC form (signature, DigiLocker, e-sign), bank ₹1 check, Lookup APIs. Partner keys POA_CLIENT_*.' },
  { name: 'FinPrim (cybrillapoa gateway)', what: 'Investor profile, investment account, funds, orders, SIPs, mandates, payments, reports. Keys FP_CLIENT_*.' },
  { name: 'ONDC', what: 'Built for ordering through POA as the seller app; not in use yet (orders go through FinPrim).' },
  { name: 'Vercel', what: 'Hosting (Mumbai, bom1) and the nightly cron (vercel.json).' },
]


export const FOLDERS: { path: string; what: string }[] = [
  { path: 'src/app/<page>/page.tsx', what: 'Screens: login, kyc, about, bank, onboarding, funds, invest, orders, sips, mandates, profile, admin, dev, knowledge' },
  { path: 'src/app/api/**/route.ts', what: 'Our API (API endpoints page). Thin: parse the body, call a src/lib function, return JSON' },
  { path: 'src/app/ondc/', what: 'ONDC callbacks (signed POSTs from POA)' },
  { path: 'src/lib/', what: 'The logic: kyc.ts, about.ts, bank.ts, onboarding.ts, lookups.ts, purchases.ts, sips.ts, fund-sync.ts …' },
  { path: 'src/lib/poa.ts, src/lib/finprim.ts', what: 'Clients for Cybrilla POA and FinPrim (tokens, logging to poa_api_logs, error mapping)' },
  { path: 'src/lib/db.ts', what: 'Database helpers: userDataDb(), appDb(), referencesDb(), reportsDb(), fundsDb(), mfDataDb(), fundDetailsDb()' },
  { path: 'src/lib/client.ts', what: 'Browser helpers: api(), useMe(), onboardingPath() (which page comes next)' },
  { path: 'src/lib/knowledge/', what: 'This Knowledge tab’s content: edit these files to update it' },
  { path: 'src/components/', what: 'ui.tsx (Screen, fields, navbar), admin/, knowledge/' },
  { path: 'src/proxy.ts', what: 'Password gate for /admin and /knowledge on the deployed site' },
  { path: 'scripts/', what: 'setup-db, move-user-collections, build-temp-isin, ondc-keys, vercel-env, check-knowledge' },
  { path: 'master-db/', what: 'Reference tables from the POA docs (ref_*) and the schema workbook' },
  { path: 'README.md', what: 'Longer notes per feature, and the POA docs’ mistakes found while testing' },
]

export const RULES = [
  'Never put a secret in the code, a commit or chat: .env.local locally, Vercel settings when deployed.',
  'Never write to Surplo’s databases (scheme_masters, mf_data, fund_details) — read-only, except mf_data.temp_isin built by its script.',
  'Investor data goes in poa_user_data; working data (orders, logs) in poa_app.',
  'Cybrilla Lookup rules: boxes unticked by default, Cybrilla’s exact consent text, only the user’s own verified number, one lookup per number, fetched data encrypted and deleted when sign-up ends.',
  'Bank account numbers are stored encrypted (DATA_ENCRYPTION_KEY); logs mask PAN / account / phone / email and redact names, DOB and addresses.',
  'After adding a route or env variable: add it to src/lib/knowledge/ and run npm run docs:check.',
]

export const PEOPLE: { who: string; role: string }[] = [
  { who: 'Kunal', role: 'Built the app so far (Dec 2026)' },
  { who: 'Paras (Cybrilla)', role: 'Cybrilla contact: POA / FinPrim sandbox, Lookup API whitelisting, screen review' },
]
