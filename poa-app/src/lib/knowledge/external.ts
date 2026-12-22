// The outside services, for the Knowledge tab's "External APIs" section (/knowledge/external).

export type External = {
  name: string; what: string; host: string; auth: string; env: string[]; docs: { label: string; url: string }[]; usedFor: string[]; gotchas?: string[]
}

export const EXTERNALS: External[] = [
  {
    name: 'Cybrilla POA (partner APIs)', what: 'KYC check, KYC form, bank check (penny drop), file upload, Lookup APIs',
    host: 'https://s.finprim.com (sandbox), tenant cybrillarta', auth: 'OAuth client credentials → Bearer token (cached ~30 min), header x-tenant-id',
    env: ['POA_AUTH_URL', 'POA_BASE_URL', 'POA_TENANT', 'POA_CLIENT_ID', 'POA_CLIENT_SECRET'],
    docs: [
      { label: 'Pre-verifications', url: 'https://poa.cybrilla.com/docs/additional-apis/pre-verifications' },
      { label: 'KYC forms', url: 'https://poa.cybrilla.com/docs/additional-apis/kyc-forms' },
      { label: 'Files', url: 'https://poa.cybrilla.com/docs/additional-apis/files' },
      { label: 'Lookups', url: 'https://poa.cybrilla.com/docs/additional-apis/lookups' },
    ],
    usedFor: ['POST/GET /poa/pre_verifications', 'POST/GET/PATCH /poa/kyc_forms, /signature, /retry_proof_details_fetch', 'POST /poa/files', 'POST/GET /v2/customer_data_lookups, /v2/bank_account_lookups'],
    gotchas: [
      'The main FinPrim keys get 403 on /poa/*: use the partner keys (POA_CLIENT_*).',
      'Location is `geolocation`, not `geo_location` as the docs say.',
      'Phone isd must be +91, not 91.',
      'POA returns 429 on quick successive calls; the app passes it on as poa_rate_limited.',
      'Lookup APIs answer "Partner is not whitelisted for ZTO usage" until Cybrilla enables them for Aureva Wealth (the app shows a friendly 503).',
      'DigiLocker and e-sign need a person to open the links: not testable automatically.',
      'KYC Forms API (early access) is not a full KYC: residents only, Aadhaar via DigiLocker as the only proof, fresh only when the KRA has no record, no rejected / deactivated KYC, and it ends at submission to the KRA (see User flow → step 5).',
    ],
  },
  {
    name: 'FinPrim (cybrillapoa gateway)', what: 'Investor profile, contacts, bank accounts, nominees, investment account, funds, orders, SIPs, mandates, payments, reports',
    host: 'https://s.finprim.com (sandbox), tenant aureva', auth: 'OAuth client credentials (FP_CLIENT_*), header x-tenant-id',
    env: ['FP_BASE_URL', 'FP_TENANT', 'FP_CLIENT_ID', 'FP_CLIENT_SECRET', 'FP_SANDBOX'],
    docs: [{ label: 'FinPrim API (cybrillapoa)', url: 'https://fintechprimitives.com/docs/api/cybrillapoa/' }],
    usedFor: ['/v2/investor_profiles, phone_numbers, email_addresses, addresses, related_parties, bank_accounts, mf_investment_accounts',
      '/v2/mf_scheme_plans/cybrillapoa/:isin (fund list, limits)', '/v2/mf_purchases, /v2/mf_purchase_plans', '/api/pg/mandates, /api/pg/payments/*, /api/pg/simulate/* (sandbox)'],
    gotchas: [
      'Investor profile name, gender, occupation and PAN are locked once set (a wrong one means a new profile).',
      'FinPrim debits each SIP instalment from the UPI Autopay mandate by itself, with retries; no cron needed (docs.fintechprimitives.com/fp-cybrillapoa-gateway/upi-autopay-debits). The app calls POST /api/pg/payments/nach only for “Pay again” after a FAILED debit.',
      'A cancelled SIP still reads "active" for a few seconds.',
    ],
  },
  {
    name: 'ONDC (orders through POA as seller app)', what: 'The ONDC buyer-app flow: /search, /select, /init, /confirm, /status, /update and their callbacks',
    host: 'POA’s BPP URI (from Cybrilla), registry https://preprod.registry.ondc.org', auth: 'Ed25519-signed requests; callbacks verified against the registry',
    env: ['ONDC_SUBSCRIBER_ID', 'ONDC_BAP_URI', 'ONDC_BPP_ID', 'ONDC_BPP_URI', 'ONDC_ARN', 'ONDC_EUIN', 'ONDC_SIGNING_PRIVATE_KEY', 'ONDC_ENCRYPTION_PRIVATE_KEY', 'ONDC_UNIQUE_KEY_ID', 'ONDC_REQUEST_ID', 'ONDC_REGISTRY_URL', 'ONDC_REGISTRY_ENCRYPTION_PUBLIC_KEY', 'ADMIN_TOKEN'],
    docs: [
      { label: 'POA ONDC API', url: 'https://poa.cybrilla.com/docs/api' },
      { label: 'ONDC signing', url: 'https://github.com/ONDC-Official/developer-docs/blob/main/registry/signing-verification.md' },
      { label: 'ONDC onboarding', url: 'https://github.com/ONDC-Official/developer-docs/blob/main/registry/Onboarding%20of%20Participants.md' },
    ],
    usedFor: ['Built: signing, callbacks, message log, lumpsum order screens (src/lib/ondc/)', 'Not in use: orders go through FinPrim today'],
    gotchas: [
      'Ordering uses FinPrim today, so most ONDC settings aren’t set yet (Env variables → ONDC orders). Keys: `node scripts/ondc-keys.mjs` (already run; they are in .env.local and on Vercel).',
      'Before the first order: a public HTTPS domain, ONDC registration, POA’s BPP id / URI from Cybrilla, our ARN and EUIN. `/api/catalog/sync` lists any setting still missing.',
    ],
  },
  {
    name: 'MongoDB (Atlas + Surplo servers)', what: 'The app’s four databases, and Surplo’s read-only fund data',
    host: 'Atlas cluster; Surplo’s Treasury server (27018), whose certificate is self-signed: the connection fails without its CA file', auth: 'Connection strings; TLS CA for Surplo',
    env: ['MONGODB_URI', 'FUNDS_MONGODB_URI', 'FUNDS_TLS_CA_FILE / FUNDS_TLS_CA'],
    docs: [], usedFor: ['See Databases'], gotchas: ['Atlas → Network Access must allow 0.0.0.0/0 for Vercel (no fixed IPs).', 'Never write to Surplo’s databases.'],
  },
]
