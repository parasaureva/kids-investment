import type { Endpoint, Method } from './types'

// Every route of this app, for the Knowledge tab's "API endpoints" section (/knowledge/api).
// One e(...) per method + path. `npm run docs:check` lists routes that have no entry here and entries whose route is gone.
// Errors come back as { error: { code, message, details? } } with the HTTP status shown (src/lib/http.ts).

const e = (method: Method, path: string, rest: Omit<Endpoint, 'method' | 'path'>): Endpoint => ({ method, path, ...rest })

export const GROUPS = [
  'Login', 'Fetch my details', 'KYC check', 'KYC form', 'About you', 'Bank account', 'Investor account', 'Funds', 'Orders (lumpsum)',
  'SIPs', 'Mandates (UPI Autopay)', 'Holdings', 'Redemptions', 'SWPs', 'Reference data', 'Admin', 'Cron', 'Standalone lookups',
] as const

const PHONE = { name: 'phone', type: 'string', required: true, note: '10-digit Indian mobile starting 6–9 (a leading +91 / 91 is removed)' }
const ID = { name: 'id', type: 'path', required: true, note: 'Our id of the record (from the list call)' }

export const ENDPOINTS: Endpoint[] = [
  // ── Login ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  e('POST', '/api/auth/otp/send', {
    group: 'Login', access: 'public', screen: '/login', summary: 'Send a login OTP to a mobile number',
    details: 'Creates an OTP (stored only as an HMAC, expires in 5 minutes). Until SMS_PROVIDER is set, no SMS is sent: test login is on and every number gets 123456.',
    body: [PHONE],
    response: '{ "sent": true, "phone": "9876523751", "expires_in_seconds": 300, "test_login": true }',
    errors: ['400 validation_failed: not a valid mobile number', '429 otp_cooldown: asked again within seconds', '429 otp_limit: too many OTPs, wait 15 minutes'],
    writes: ['poa_app.otp_requests'],
  }),
  e('POST', '/api/auth/otp/verify', {
    group: 'Login', access: 'public', screen: '/login/verify', summary: 'Check the OTP, create the user on first login, start the session',
    details: 'Sets the session cookie. For a new user who ticked the "Fetch my details" boxes on /login, records the consents and starts the bank lookup (src/lib/lookups.ts startFromLogin). A lookup problem never fails the login.',
    body: [PHONE, { name: 'otp', type: 'string', required: true, note: '6 digits' },
      { name: 'customer_consent', type: 'boolean', note: 'Details lookup box ticked (new users only)' },
      { name: 'bank_consent', type: 'boolean', note: 'Bank lookup box ticked (new users only)' }],
    response: '{ "user": { "id": "…", "phone": "9876523751", "onboarding_stage": "PHONE_VERIFIED", "kyc_status": "NOT_STARTED", … }, "next_step": "…" }',
    errors: ['400 otp_incorrect (attempts_left in details)', '400 otp_expired', '429 otp_attempts_exceeded'],
    calls: ['POST /v2/bank_account_lookups (if the bank box was ticked)'],
    writes: ['poa_app.otp_requests', 'poa_user_data.users', 'poa_app.sessions', 'poa_user_data.consents', 'poa_user_data.lookups'],
  }),
  e('POST', '/api/auth/logout', { group: 'Login', access: 'user', summary: 'End the session (clears the cookie)', response: '{ "logged_out": true }', writes: ['poa_app.sessions'] }),
  e('GET', '/api/auth/test-login', {
    group: 'Login', access: 'public', screen: '/login', summary: 'The test OTP while test login is on, else null',
    details: 'The login screens show the code so testers can get in without an SMS. Returns null once SMS_PROVIDER is set.',
    response: '{ "code": "123456" }',
  }),
  e('GET', '/api/me', {
    group: 'Login', access: 'user', summary: 'The logged-in user, their stage and what to show next',
    details: 'Every screen uses this (useMe). `has_about`, `has_bank`, `lookup_offer`, `kyc_status` and `onboarding_stage` decide which page comes next (onboardingPath in src/lib/client.ts).',
    response: '{ "user": { "phone": "…", "name": "…", "pan": "ABCXX****F", "kyc_status": "VERIFIED", "onboarding_stage": "READY", "has_about": true, … }, "next_step": "…" }',
    errors: ['401 not_logged_in'],
  }),

  // ── Fetch my details ───────────────────────────────────────────────────────────────────────────────────────────────
  e('GET', '/api/lookups', {
    group: 'Fetch my details', access: 'user', screen: '/kyc, /about, /bank, /kyc/form, /onboarding', summary: 'Status of the user’s lookups and the fetched details mapped to each screen',
    details: 'Asks Cybrilla about pending lookups first. When the bank lookup has an account holder name and the details lookup is still waiting, it starts the details lookup with that name. `needs_name` = the details box was ticked but no name came from the bank lookup: /kyc asks for it.',
    response: '{ "offer": "fetched", "customer": { "status": "successful", "fields_found": ["pan", …] }, "bank": { "status": "successful", … }, "needs_name": false,\n  "prefill": { "kyc": { "pan", "name", "date_of_birth", "email" }, "details": { "gender", "occupation", "income_slab", "email" }, "address": { … }, "bank": { "account_number", "ifsc_code", "account_type", "account_holder_name" } } }',
    calls: ['GET /v2/customer_data_lookups/:id', 'GET /v2/bank_account_lookups/:id', 'POST /v2/customer_data_lookups (chained)'],
    writes: ['poa_user_data.lookups'],
  }),
  e('POST', '/api/lookups/customer', {
    group: 'Fetch my details', access: 'user', screen: '/kyc (name question)', summary: 'Start the details lookup with a name the user types',
    details: 'Only when `needs_name` is true (details box ticked at login, but no name from the bank lookup). Uses the consent recorded at login.',
    body: [{ name: 'name', type: 'string', required: true, note: 'Full name as on PAN, letters only, 2–70 characters' }],
    response: 'Same as GET /api/lookups',
    errors: ['503 lookup_unavailable: Cybrilla has not enabled the Lookup APIs for us yet', '409 already_looked_up'],
    calls: ['POST /v2/customer_data_lookups'], writes: ['poa_user_data.lookups', 'poa_user_data.users'],
  }),
  e('POST', '/api/lookups/skip', {
    group: 'Fetch my details', access: 'user', screen: '/kyc (name question)', summary: '"Fill in myself": drop the waiting details lookup',
    response: '{ "skipped": true }', writes: ['poa_user_data.users'],
  }),

  // ── KYC check ──────────────────────────────────────────────────────────────────────────────────────────────────────
  e('POST', '/api/kyc/start', {
    group: 'KYC check', access: 'user', screen: '/kyc', summary: 'Save PAN, name, DOB, email and start the KYC check',
    details: 'Checks KYC readiness with the KRAs and verifies PAN, name and DOB against the Income Tax database. Then poll GET /api/kyc/status. If the PAN or name changed before KYC was verified, the user’s bank accounts have to be verified again.',
    body: [{ name: 'pan', type: 'string', required: true, note: 'ABCDE1234F' }, { name: 'name', type: 'string', required: true, note: 'As on PAN, letters only' },
      { name: 'date_of_birth', type: 'string', required: true, note: 'YYYY-MM-DD' }, { name: 'email', type: 'string', note: 'Optional' },
      { name: 'consent', type: 'true', required: true, note: 'KYC check consent' }],
    response: '{ "pre_verification_id": "pv_…", "status": "accepted", "next_step": "poll GET /api/kyc/status …" }',
    errors: ['409 pan_in_use: PAN linked to another mobile', '409 kyc_already_verified', '429 poa_rate_limited'],
    calls: ['POST /poa/pre_verifications'], writes: ['poa_user_data.users', 'poa_user_data.consents', 'poa_user_data.pre_verifications'],
  }),
  e('GET', '/api/kyc/status', {
    group: 'KYC check', access: 'user', screen: '/kyc/checking', summary: 'Poll the KYC check; `next` says what to show',
    details: '`next`: wait_for_check (poll again) · kyc_done (KYC-registered: go on) · kyc_form (needs the POA KYC form) · fix_details (PAN / name / DOB did not match, `problems` lists which) · wait_for_kra (form submitted, KRA processing) · retry_later · contact_support.',
    response: '{ "status": "completed", "next": "kyc_done", "problems": null, "code": null }',
    calls: ['GET /poa/pre_verifications/:id'], writes: ['poa_user_data.pre_verifications', 'poa_user_data.users'],
  }),
  e('POST', '/api/kyc/recheck', {
    group: 'KYC check', access: 'user', screen: '/kyc/pending', summary: 'Run the readiness check again (after the KYC form, while the KRA processes it)',
    response: '{ "pre_verification_id": "pv_…", "status": "accepted", "next_step": "poll GET /api/kyc/status" }',
    errors: ['409 kyc_not_started'], calls: ['POST /poa/pre_verifications'], writes: ['poa_user_data.pre_verifications'],
  }),

  // ── KYC form ───────────────────────────────────────────────────────────────────────────────────────────────────────
  e('POST', '/api/kyc/form', {
    group: 'KYC form', access: 'user', screen: '/kyc/form', summary: 'Create the POA KYC form (only for users who are not KYC-registered)',
    details: 'Type (fresh / modify) comes from the KYC check. The /kyc/form page then sends the details, occupation and other steps itself from "About you", so the user only does signature, DigiLocker and e-sign.',
    response: '{ "id": "kycf_…", "status": "created", "fields_needed": ["gender", …], "digilocker_url": null, "esign_url": null }',
    errors: ['409 kyc_not_started', '409 kyc_form_not_needed', '409 kyc_form_exists'],
    calls: ['POST /poa/kyc_forms'], writes: ['poa_user_data.kyc_details', 'poa_user_data.users'],
  }),
  e('GET', '/api/kyc/form', {
    group: 'KYC form', access: 'user', screen: '/kyc/form', summary: 'Refresh the form: status, fields still needed, DigiLocker and e-sign links',
    errors: ['404 no_kyc_form'], calls: ['GET /poa/kyc_forms/:id'], writes: ['poa_user_data.kyc_details', 'poa_user_data.users'],
  }),
  e('PATCH', '/api/kyc/form', {
    group: 'KYC form', access: 'user', screen: '/kyc/form', summary: 'Send form fields (values checked against poa_references)',
    details: 'Spouse name is required when married, father’s name otherwise. Records the kyc_declarations consent. Location is sent to POA as `geolocation` (POA’s docs say geo_location, which it rejects).',
    body: [{ name: 'gender, marital_status, father_name, spouse_name', type: 'string', note: 'POA values (ref_gender, ref_marital_status)' },
      { name: 'occupation_type, income_slab, pep_details', type: 'string', note: 'POA values (ref_occupation, ref_income_slab, ref_pep_status)' },
      { name: 'country_of_birth, place_of_birth', type: 'string', note: 'Country is 2 letters (IN)' },
      { name: 'citizenship_countries, nationality_country, residential_status', type: 'string[] / string', note: 'IN, resident_individual' },
      { name: 'tax_residency_other_than_india', type: 'boolean', note: 'Always false in the app' },
      { name: 'email_address', type: 'string', note: 'Also saved on the user' },
      { name: 'geo_location', type: '{ latitude, longitude }', note: 'Read in the browser on /about' }],
    errors: ['400 spouse_name_required / father_name_required', '400 validation_failed: value not in the reference table'],
    calls: ['PATCH /poa/kyc_forms'], writes: ['poa_user_data.kyc_details', 'poa_user_data.consents'],
  }),
  e('POST', '/api/kyc/form/signature', {
    group: 'KYC form', access: 'user', screen: '/kyc/form', summary: 'Upload the signature photo (multipart field `file`)',
    body: [{ name: 'file', type: 'file', required: true, note: 'png, jpg, jpeg or pdf, up to 5 MB' }],
    errors: ['400 file_required / bad_file_type / file_too_large', '404 no_kyc_form'],
    calls: ['POST /poa/kyc_forms/:id/signature'], writes: ['poa_user_data.kyc_details'],
  }),
  e('POST', '/api/kyc/form/retry-proof', {
    group: 'KYC form', access: 'user', screen: '/kyc/form', summary: 'DigiLocker fetch failed: get a fresh DigiLocker link',
    calls: ['POST /poa/kyc_forms/:id/retry_proof_details_fetch'], writes: ['poa_user_data.kyc_details'],
  }),
  e('GET', '/api/kyc/callback/[step]', {
    group: 'KYC form', access: 'browser', summary: 'Where POA sends the browser back after DigiLocker (`proof`) or e-sign (`esign`)',
    details: 'Refreshes the form from POA, then redirects to /kyc/form, which shows the next step. The URLs sent to POA are built from APP_BASE_URL.',
    query: [{ name: 'step', type: 'path', required: true, note: 'proof | esign' }],
    errors: ['404 unknown_step'], calls: ['GET /poa/kyc_forms/:id'], writes: ['poa_user_data.kyc_details', 'poa_user_data.users'],
  }),

  // ── About you ──────────────────────────────────────────────────────────────────────────────────────────────────────
  e('GET', '/api/about', {
    group: 'About you', access: 'user', screen: '/about', summary: 'What the "About you" page starts with',
    details: 'Saved answers, else fetched details (lookups), else defaults (country IN, payment UPI). `needs_kyc_form` decides whether marital status / father’s or spouse’s name are required and the KYC declaration is shown.',
    response: '{ "saved": false, "needs_kyc_form": false, "known": { "name", "date_of_birth", "phone" }, "values": { "marital_status": null, "pep_details": null, … } }',
  }),
  e('POST', '/api/about', {
    group: 'About you', access: 'user', screen: '/about', summary: 'Save the answers used by the KYC form, FinPrim and the bank account',
    details: 'Asked once, after the KYC check. Users who need the KYC form must give marital status, father’s / spouse’s name and tick the declaration; for others those are optional. Country of birth is always IN.',
    body: [{ name: 'pep_details', type: 'string', required: true, note: 'not_applicable | pep_exposed | pep_related' },
      { name: 'place_of_birth', type: 'string', required: true, note: 'City' },
      { name: 'source_of_wealth', type: 'string', required: true, note: 'salary | business | gift | ancestral_property | rental_income | prize_money | royalty | others' },
      { name: 'preferred_payment_mode', type: 'string', required: true, note: 'UPI | NETBANKING' },
      { name: 'gender, occupation, income_slab, email, address', type: 'string / object', required: true, note: 'Pre-filled from lookups when found; address = { line1, line2?, line3?, postal_code }' },
      { name: 'marital_status, father_name, spouse_name', type: 'string', note: 'Required only for users who need the KYC form' },
      { name: 'kyc_declarations, geo_location', type: 'true / object', note: 'Only for users who need the KYC form' }],
    errors: ['409 kyc_not_started', '400 validation_failed (field list in details)'],
    writes: ['poa_user_data.users (about)', 'poa_user_data.consents (kyc_declarations)'],
  }),

  // ── Bank account ───────────────────────────────────────────────────────────────────────────────────────────────────
  e('POST', '/api/bank-accounts', {
    group: 'Bank account', access: 'user', screen: '/bank', summary: 'Save a bank account and start the ₹1 check (penny drop)',
    details: 'Sign-up step after the KYC check. Needs PAN and name saved (POST /api/kyc/start). In the sandbox the ₹1 check is only simulated (accounts ending 1193 / 1515). The account number is stored encrypted. The payment mode is set later from the "About you" answer. Then poll GET /api/bank-accounts/[id].',
    body: [{ name: 'account_number', type: 'string', required: true, note: '9–18 digits' }, { name: 'ifsc_code', type: 'string', required: true, note: 'HDFC0001234' },
      { name: 'account_type', type: 'string', required: true, note: 'savings | current (nre_savings / nro_savings accepted by the API, not offered on screen)' },
      { name: 'preferred_payment_mode', type: 'string', note: 'UPI | NETBANKING' }, { name: 'consent', type: 'true', required: true, note: 'Bank verification consent' }],
    response: '{ "bank_account": { "id": "…", "bank_name": "HDFC Bank", "account_last4": "1193", "verification_status": "pending", … }, "next_step": "poll …" }',
    errors: ['409 pan_needed', '409 bank_account_exists'],
    calls: ['POST /poa/pre_verifications (name + bank_accounts)'], writes: ['poa_user_data.bank_accounts', 'poa_user_data.pre_verifications', 'poa_user_data.consents'],
  }),
  e('GET', '/api/bank-accounts', { group: 'Bank account', access: 'user', screen: '/profile', summary: 'The user’s bank accounts', response: '{ "bank_accounts": [ … ] }' }),
  e('GET', '/api/bank-accounts/[id]', {
    group: 'Bank account', access: 'user', screen: '/bank', summary: 'Poll the ₹1 check; a verified account becomes the default',
    query: [ID], calls: ['GET /poa/pre_verifications/:id'], writes: ['poa_user_data.bank_accounts', 'poa_user_data.users'],
  }),
  e('PATCH', '/api/bank-accounts/[id]', {
    group: 'Bank account', access: 'user', screen: '/profile', summary: 'Change the preferred payment mode, or make it the default account',
    query: [ID], body: [{ name: 'preferred_payment_mode', type: 'string', note: 'UPI | NETBANKING' }, { name: 'is_default', type: 'true', note: 'Only for a verified account' }],
    errors: ['409 not_verified'], writes: ['poa_user_data.bank_accounts', 'poa_user_data.users'],
  }),
  e('POST', '/api/bank-accounts/[id]/proof', {
    group: 'Bank account', access: 'user', summary: 'Upload a bank proof when the check asks for one, and re-run the check',
    body: [{ name: 'file', type: 'file', required: true, note: 'pdf, jpeg, jpg or png, up to 10 MB' }],
    errors: ['409 already_verified', '400 file_required / bad_file_type / file_too_large'],
    calls: ['POST /poa/files', 'POST /poa/pre_verifications'], writes: ['poa_user_data.bank_accounts'],
  }),

  // ── Investor account ───────────────────────────────────────────────────────────────────────────────────────────────
  e('GET', '/api/onboarding', {
    group: 'Investor account', access: 'user', screen: '/onboarding', summary: 'Where the user is in the FinPrim steps, what is done, what to pre-fill',
    response: '{ "next": "nominee", "has_about": true, "done": { "profile": { … }, "phone": { … }, "email": { … }, "address": { … } }, "prefill": { … } }',
  }),
  e('POST', '/api/onboarding/[step]', {
    group: 'Investor account', access: 'user', screen: '/onboarding', summary: 'One FinPrim step: prepare · details · address · nominee · finish',
    details: 'prepare = details + address made from "About you" (what the app uses now). nominee = a nominee or { opt_out: true, consent: true }. finish = bank account + investment account on FinPrim, user → READY, fetched lookup data wiped. details / address remain for users without "About you".',
    body: [{ name: 'step', type: 'path', required: true, note: 'prepare | details | address | nominee | finish' },
      { name: 'nominee: name, relationship, date_of_birth', type: 'string', note: 'Plus optional id_proof, contact { same_as_mine | email, phone, address }, guardian (minor nominee)' },
      { name: 'nominee: opt_out, consent', type: 'true', note: 'No nominee (records nominee_opt_out)' },
      { name: 'finish: nominations_info_visibility', type: 'string', note: 'show_all_nominee_names | show_nomination_status' }],
    response: 'The GET /api/onboarding view',
    errors: ['409 kyc_not_verified', '400 FinPrim validation (passed on)'],
    calls: ['POST /v2/investor_profiles', 'POST /v2/phone_numbers', 'POST /v2/email_addresses', 'POST /v2/addresses', 'POST /v2/related_parties', 'POST /v2/bank_accounts', 'POST /v2/mf_investment_accounts'],
    writes: ['poa_user_data.investor_profiles, addresses, related_parties, bank_accounts, investment_accounts', 'poa_user_data.users'],
  }),

  // ── Funds ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  e('GET', '/api/funds', {
    group: 'Funds', access: 'public', screen: '/funds', summary: 'Browse funds (no login needed)',
    details: 'Every fund in poa_references.fp_funds: the Treasury scheme_master ISINs FinPrim returned data for (refreshed nightly by the cron). Inactive funds are hidden.',
    query: [{ name: 'q', type: 'string', note: 'Search in the name' }, { name: 'amc', type: 'string', note: 'Fund house' }, { name: 'option', type: 'string', note: 'growth | idcw …' },
      { name: 'sort', type: 'string', note: 'name (default) …' }, { name: 'page, limit', type: 'number', note: 'Paging (limit 20)' }],
    response: '{ "funds": [ { "isin", "name", "fund_house", "category", … } ], "total": 7000, "facets": { "fund_houses": [ … ] } }',
  }),
  e('GET', '/api/funds/[isin]', {
    group: 'Funds', access: 'public', screen: '/funds/[isin]', summary: 'One fund: FinPrim’s Fund Scheme V2 object with its thresholds',
    query: [{ name: 'isin', type: 'path', required: true, note: 'INF179K01XX9' }], errors: ['400 bad_isin', '404 fund_not_found'],
  }),

  // ── Orders (lumpsum) ───────────────────────────────────────────────────────────────────────────────────────────────
  e('GET', '/api/orders/limits/[isin]', {
    group: 'Orders (lumpsum)', access: 'user', screen: '/invest/[isin]', summary: 'Can this fund be bought here, its amount limits, and the paying bank',
    calls: ['GET /v2/mf_scheme_plans/cybrillapoa/:isin'],
  }),
  e('POST', '/api/orders', {
    group: 'Orders (lumpsum)', access: 'user', screen: '/invest/[isin]', summary: 'Place a lumpsum order',
    details: 'FinPrim reviews it next; the order page follows it (OTP → consent → UPI payment → confirm).',
    body: [{ name: 'isin', type: 'string', required: true, note: 'Fund ISIN' }, { name: 'amount', type: 'number', required: true, note: 'Whole rupees' }],
    calls: ['POST /v2/mf_purchases'], writes: ['poa_app.fp_purchases'],
  }),
  e('GET', '/api/orders', { group: 'Orders (lumpsum)', access: 'user', screen: '/orders', summary: 'The user’s orders, newest first (SIP instalments included)', response: '{ "orders": [ … ] }' }),
  e('GET', '/api/orders/[id]', {
    group: 'Orders (lumpsum)', access: 'user', screen: '/orders/[id]', summary: 'One order, refreshed from FinPrim; `step` says what the screen shows',
    query: [ID], calls: ['GET /v2/mf_purchases/:id'], writes: ['poa_app.fp_purchases'],
  }),
  e('POST', '/api/orders/[id]/otp', {
    group: 'Orders (lumpsum)', access: 'user', screen: '/orders/[id]', summary: 'Send the order-consent OTP to the investor’s mobile (SEBI two-factor)',
    query: [ID], writes: ['poa_app.otp_requests'],
  }),
  e('POST', '/api/orders/[id]/confirm', {
    group: 'Orders (lumpsum)', access: 'user', screen: '/orders/[id]', summary: 'OTP → FinPrim consent → UPI payment → confirm (re-runnable)',
    body: [{ name: 'otp', type: 'string', note: '6 digits' }, { name: 'pay_with', type: 'object', note: '{ type: "uri" } (UPI app link / QR, default) or { type: "collect", vpa: "name@bank" }' }],
    calls: ['PATCH /v2/mf_purchases (consent)', 'POST /api/pg/payments/netbanking (method UPI, provider ONDC)', 'PATCH /v2/mf_purchases (confirmed)'], writes: ['poa_app.fp_purchases', 'poa_app.fp_payments', 'poa_user_data.consents'],
  }),
  e('POST', '/api/orders/[id]/cancel', {
    group: 'Orders (lumpsum)', access: 'user', screen: '/orders/[id]', summary: 'Cancel an order the investor hasn’t confirmed', query: [ID],
    calls: ['POST /v2/mf_purchases/:id/cancel'], writes: ['poa_app.fp_purchases'],
  }),
  e('POST', '/api/orders/[id]/simulate', {
    group: 'Orders (lumpsum)', access: 'user', screen: '/orders/[id]', summary: 'Sandbox only: mark the payment SUCCESS or FAILED',
    body: [{ name: 'status', type: 'string', required: true, note: 'SUCCESS | FAILED' }], calls: ['POST /api/pg/simulate/payments/:id'], writes: ['poa_app.fp_payments'],
  }),

  // ── SIPs ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  e('GET', '/api/sips/limits/[isin]', {
    group: 'SIPs', access: 'user', screen: '/invest/[isin]?mode=sip', summary: 'Does this fund allow SIPs, its limits per frequency, the user’s approved mandates',
    errors: ['400 bad_isin'],
  }),
  e('POST', '/api/sips', {
    group: 'SIPs', access: 'user', screen: '/invest/[isin]?mode=sip', summary: 'Start a SIP paid from a UPI Autopay mandate',
    body: [{ name: 'isin', type: 'string', required: true, note: 'Fund ISIN' }, { name: 'frequency', type: 'string', required: true, note: 'monthly | daily | calendar_day_daily' },
      { name: 'amount', type: 'number', required: true, note: 'Whole rupees' }, { name: 'installment_day', type: 'number', note: '1–28 (monthly)' },
      { name: 'number_of_installments', type: 'number', required: true, note: 'How many instalments' }, { name: 'mandate_id', type: 'number', required: true, note: 'An approved mandate' }],
    calls: ['POST /v2/mf_purchase_plans (systematic, payment_method: mandate, gateway: ondc)'], writes: ['poa_app.fp_purchase_plans'],
  }),
  e('GET', '/api/sips', { group: 'SIPs', access: 'user', screen: '/sips', summary: 'The user’s SIPs, newest first' }),
  e('GET', '/api/sips/[id]', {
    group: 'SIPs', access: 'user', screen: '/sips/[id]', summary: 'One SIP with its instalments and FinPrim’s debit of each',
    details: 'FinPrim creates and debits each instalment from the mandate by itself (payment the day before, debit in NPCI hours, 3 retries). The app only reads them: GET /api/pg/payments?amc_order_ids=….',
    query: [ID], calls: ['GET /v2/mf_purchase_plans/:id', 'GET /v2/mf_purchases?plan=', 'POST /api/pg/payments/nach'], writes: ['poa_app.fp_purchase_plans', 'poa_app.fp_purchases', 'poa_app.fp_payments'],
  }),
  e('POST', '/api/sips/[id]/otp', { group: 'SIPs', access: 'user', screen: '/sips/[id]', summary: 'Send the SIP consent OTP', query: [ID], writes: ['poa_app.otp_requests'] }),
  e('POST', '/api/sips/[id]/confirm', {
    group: 'SIPs', access: 'user', screen: '/sips/[id]', summary: 'OTP → consent → SIP confirmed (goes active)', body: [{ name: 'otp', type: 'string', required: true, note: '6 digits' }],
    calls: ['PATCH /v2/mf_purchase_plans { state: confirmed, consent }'], writes: ['poa_app.fp_purchase_plans', 'poa_user_data.consents'],
  }),
  e('POST', '/api/sips/[id]/skip', {
    group: 'SIPs', access: 'user', screen: '/sips/[id]', summary: 'Skip the instalments between two dates',
    body: [{ name: 'from', type: 'string', required: true, note: 'yyyy-mm-dd' }, { name: 'to', type: 'string', required: true, note: 'yyyy-mm-dd, on or after from' }],
    calls: ['POST /v2/mf_purchase_plans/:id/skip_instructions'],
  }),
  e('POST', '/api/sips/[id]/cancel', {
    group: 'SIPs', access: 'user', screen: '/sips/[id]', summary: 'Cancel the SIP with one of FinPrim’s cancellation codes',
    details: 'FinPrim answers with the plan still active and turns it cancelled a few seconds later; the page re-checks every 3 s.',
    body: [{ name: 'cancellation_code', type: 'string', required: true, note: 'invest_later | amount_not_available | switch_to_other_scheme | … | custom_reason' },
      { name: 'reason', type: 'string', note: 'Free text, up to 200 characters' }],
    calls: ['POST /v2/mf_purchase_plans/cancel'], writes: ['poa_app.fp_purchase_plans'],
  }),
  e('POST', '/api/sips/[id]/instalments', {
    group: 'SIPs', access: 'user', screen: '/sips/[id]', summary: 'Sandbox only: make the next instalment now (it skips FinPrim’s day-before debit, so debit it by hand with …/pay)',
    calls: ['POST /v2/mf_purchases { plan }'], writes: ['poa_app.fp_purchases'],
  }),
  e('POST', '/api/sips/[id]/instalments/[pid]/pay', {
    group: 'SIPs', access: 'user', screen: '/sips/[id]', summary: '“Pay again”: debit this instalment from the mandate after FinPrim’s own debit FAILED (sandbox: also an on-the-spot instalment)',
    details: 'Refused (409 not_payable) while FinPrim’s debit is pending or succeeded: FinPrim debits every instalment by itself.',
    calls: ['POST /api/pg/payments/nach'], writes: ['poa_app.fp_payments'],
  }),
  e('POST', '/api/sips/[id]/instalments/[pid]/simulate', {
    group: 'SIPs', access: 'user', screen: '/sips/[id]', summary: 'Sandbox only: mark the instalment’s debit SUCCESS or FAILED',
    body: [{ name: 'status', type: 'string', required: true, note: 'SUCCESS | FAILED' }], calls: ['POST /api/pg/simulate/payments/:id'], writes: ['poa_app.fp_payments'],
  }),

  // ── Holdings, redemptions, SWPs (src/lib/holdings.ts, redemptions.ts, swps.ts) ─────────────────────────
  e('GET', '/api/holdings', {
    group: 'Holdings', access: 'user', screen: '/holdings', summary: 'What the user holds, live from FinPrim: totals, and units / value / gain per fund and folio',
    details: 'Not stored. `processing` lists paid purchases whose units aren’t allotted yet. Units come only from FinPrim, never from our own orders.',
    response: '{ "totals": { "value", "invested", "gain", "gain_percent" }, "holdings": [ … ], "processing": [ … ] }',
    calls: ['GET /api/oms/investment_accounts/:old_id/holdings'],
  }),
  e('GET', '/api/redemptions/limits/[isin]', {
    group: 'Redemptions', access: 'user', screen: '/redeem/[isin]', summary: 'Can this fund be redeemed, its amount and unit limits, and the user’s folios of it',
    calls: ['GET /v2/mf_scheme_plans/cybrillapoa/:isin', 'GET /api/oms/investment_accounts/:old_id/holdings'],
  }),
  e('POST', '/api/redemptions', {
    group: 'Redemptions', access: 'user', screen: '/redeem/[isin]', summary: 'Redeem an amount, a number of units, or everything in a folio',
    details: 'FinPrim reviews it in the background; then the OTP. One that is never confirmed expires at FinPrim’s cut-off (its docs have no cancel call).',
    body: [{ name: 'isin', type: 'string', required: true, note: 'The fund' }, { name: 'folio_number', type: 'string', required: true, note: 'A folio from /api/holdings' },
      { name: 'amount', type: 'number', note: 'Whole rupees. Send exactly one of amount, units, all' }, { name: 'units', type: 'number', note: 'Units to sell' },
      { name: 'all', type: 'true', note: 'Sell everything' }],
    errors: ['409 not_held: the user doesn’t hold this fund in that folio', '409 nothing_redeemable: no units free to sell', '409 already_redeeming: a full redemption of that folio is under way'],
    calls: ['POST /v2/mf_redemptions'], writes: ['poa_app.fp_redemptions'],
  }),
  e('GET', '/api/redemptions', { group: 'Redemptions', access: 'user', screen: '/holdings', summary: 'The user’s redemptions, newest first (SWP instalments included)', response: '{ "redemptions": [ … ] }' }),
  e('GET', '/api/redemptions/[id]', {
    group: 'Redemptions', access: 'user', screen: '/redemptions/[id]', summary: 'One redemption, refreshed from FinPrim; `step` says where it is', query: [ID],
    calls: ['GET /v2/mf_redemptions/:id'], writes: ['poa_app.fp_redemptions'],
  }),
  e('POST', '/api/redemptions/[id]/otp', { group: 'Redemptions', access: 'user', screen: '/redemptions/[id]', summary: 'Send the redemption consent OTP', query: [ID], errors: ['409 not_ready_for_consent: FinPrim hasn’t finished its review, or it is already confirmed'], writes: ['poa_app.otp_requests'] }),
  e('POST', '/api/redemptions/[id]/confirm', {
    group: 'Redemptions', access: 'user', screen: '/redemptions/[id]', summary: 'OTP → consent → redemption confirmed', query: [ID], body: [{ name: 'otp', type: 'string', required: true, note: '6 digits' }],
    calls: ['PATCH /v2/mf_redemptions { state: confirmed, consent }'], writes: ['poa_app.fp_redemptions', 'poa_user_data.consents'],
  }),
  e('GET', '/api/swps/limits/[isin]', {
    group: 'SWPs', access: 'user', screen: '/redeem/[isin]?mode=swp', summary: 'Does this fund allow SWPs, its limits and dates (monthly only), and the user’s folios of it',
    calls: ['GET /v2/mf_scheme_plans/cybrillapoa/:isin', 'GET /api/oms/investment_accounts/:old_id/holdings'],
  }),
  e('POST', '/api/swps', {
    group: 'SWPs', access: 'user', screen: '/redeem/[isin]?mode=swp', summary: 'Start an SWP: a fixed amount paid to the user’s bank every month',
    details: 'FinPrim reviews it, then the OTP. Once active, FinPrim makes a redemption each month by itself. No mandate: the money goes out.',
    body: [{ name: 'isin', type: 'string', required: true, note: 'The fund' }, { name: 'folio_number', type: 'string', required: true, note: 'A folio from /api/holdings' },
      { name: 'amount', type: 'number', required: true, note: 'Whole rupees a month' }, { name: 'installment_day', type: 'number', required: true, note: '1–28, one of the fund’s dates' },
      { name: 'number_of_installments', type: 'number', required: true, note: 'At least the fund’s minimum' }],
    errors: ['409 not_held: the user doesn’t hold this fund in that folio', '409 nothing_redeemable: no units free to sell'],
    calls: ['POST /v2/mf_redemption_plans'], writes: ['poa_app.fp_redemption_plans'],
  }),
  e('GET', '/api/swps', { group: 'SWPs', access: 'user', screen: '/holdings', summary: 'The user’s SWPs, newest first', response: '{ "swps": [ … ] }' }),
  e('GET', '/api/swps/[id]', {
    group: 'SWPs', access: 'user', screen: '/swps/[id]', summary: 'One SWP with its instalments, refreshed from FinPrim', query: [ID],
    calls: ['GET /v2/mf_redemption_plans/:id', 'GET /v2/mf_redemptions?plan='], writes: ['poa_app.fp_redemption_plans', 'poa_app.fp_redemptions'],
  }),
  e('POST', '/api/swps/[id]/otp', { group: 'SWPs', access: 'user', screen: '/swps/[id]', summary: 'Send the SWP consent OTP', query: [ID], errors: ['409 not_ready_for_consent: FinPrim hasn’t finished its review, or it is already confirmed'], writes: ['poa_app.otp_requests'] }),
  e('POST', '/api/swps/[id]/confirm', {
    group: 'SWPs', access: 'user', screen: '/swps/[id]', summary: 'OTP → consent → SWP confirmed', query: [ID], body: [{ name: 'otp', type: 'string', required: true, note: '6 digits' }],
    calls: ['PATCH /v2/mf_redemption_plans { state: confirmed, consent }'], writes: ['poa_app.fp_redemption_plans', 'poa_user_data.consents'],
  }),
  e('POST', '/api/swps/[id]/skip', {
    group: 'SWPs', access: 'user', screen: '/swps/[id]', summary: 'Skip the instalments between two dates (2 days’ notice)', query: [ID],
    body: [{ name: 'from', type: 'string', required: true, note: 'yyyy-mm-dd, at least 2 days from today' }, { name: 'to', type: 'string', required: true, note: 'yyyy-mm-dd, after from' }],
    errors: ['409 not_active: only an active SWP can skip'], calls: ['POST /v2/mf_redemption_plans/:id/skip_instructions'],
  }),
  e('POST', '/api/swps/[id]/cancel', {
    group: 'SWPs', access: 'user', screen: '/swps/[id]', summary: 'Stop the SWP', query: [ID],
    errors: ['409 cannot_cancel: already cancelled, completed or failed'], calls: ['POST /v2/mf_redemption_plans/:id/cancel'], writes: ['poa_app.fp_redemption_plans'],
  }),

  // ── Mandates ───────────────────────────────────────────────────────────────────────────────────────────────────────
  e('GET', '/api/mandates', { group: 'Mandates (UPI Autopay)', access: 'user', screen: '/mandates', summary: 'The user’s mandates on their payout bank account' }),
  e('POST', '/api/mandates', {
    group: 'Mandates (UPI Autopay)', access: 'user', screen: '/mandates/new', summary: 'Create a UPI Autopay mandate; next: authorize',
    body: [{ name: 'limit', type: 'number', required: true, note: 'Maximum debit, whole rupees' }],
    calls: ['POST /api/pg/mandates (UPI, CYBRILLAPOA)'], writes: ['poa_app.fp_mandates'],
  }),
  e('GET', '/api/mandates/[id]', { group: 'Mandates (UPI Autopay)', access: 'user', summary: 'One mandate, refreshed from FinPrim', query: [ID], calls: ['GET /api/pg/mandates/:id'], writes: ['poa_app.fp_mandates'] }),
  e('POST', '/api/mandates/[id]/authorize', {
    group: 'Mandates (UPI Autopay)', access: 'user', screen: '/mandates/new', summary: 'The UPI Autopay approval link (token_url) for a CREATED mandate',
    calls: ['POST /api/pg/payments/emandate/auth'], writes: ['poa_app.fp_payments'],
  }),
  e('POST', '/api/mandates/[id]/cancel', {
    group: 'Mandates (UPI Autopay)', access: 'user', screen: '/mandates', summary: 'Cancel the mandate (refused while a SIP still pays from it)',
    calls: ['POST /api/pg/mandates/:id/cancel'], writes: ['poa_app.fp_mandates'],
  }),
  e('POST', '/api/mandates/[id]/simulate', {
    group: 'Mandates (UPI Autopay)', access: 'user', screen: '/mandates/new', summary: 'Sandbox only: approve or reject as the UPI app would',
    body: [{ name: 'status', type: 'string', required: true, note: 'APPROVED | REJECTED' }], calls: ['POST /api/pg/simulate/mandates/:id'], writes: ['poa_app.fp_mandates'],
  }),

  // ── Reference data ─────────────────────────────────────────────────────────────────────────────────────────────────
  e('GET', '/api/reference/[table]', {
    group: 'Reference data', access: 'public', summary: 'Dropdown values from poa_references, e.g. /api/reference/ref_country',
    query: [{ name: 'table', type: 'path', required: true, note: 'A ref_* table: ref_country, ref_occupation, ref_income_slab, ref_gender, …' }],
    response: '{ "table": "ref_country", "rows": [ { "api_value": "IN", "description": "India" }, … ] }',
  }),

  // ── Admin ────────────────────────────────────────────────────────────────────────────────────────────────────────
  e('POST', '/api/admin/login', {
    group: 'Admin', access: 'public', screen: '/admin/login',
    summary: 'Sign in to Admin and Knowledge on the deployed sandbox site',
    details: 'Checks the email against CONSOLE_EMAIL (any case) and the password against CONSOLE_PASSWORD, then sets the poa_console cookie for 12 hours (src/lib/console-auth.ts). A wrong pair waits 0.8 s. Development: answers signed_in without checking (no sign-in there). 404 when the console is off (production without CONSOLE_EMAIL or CONSOLE_PASSWORD, or not the sandbox).',
    body: [{ name: 'email', type: 'string', required: true, note: 'CONSOLE_EMAIL' }, { name: 'password', type: 'string', required: true, note: 'CONSOLE_PASSWORD' }],
    response: '{ "signed_in": true }', errors: ['401 wrong_credentials', '404 not_found'],
  }),
  e('DELETE', '/api/admin/login', { group: 'Admin', access: 'public', summary: 'Sign out of Admin and Knowledge (clears the poa_console cookie)', response: '{ "signed_in": false }' }),
  e('GET', '/api/admin/cron', { group: 'Admin', access: 'admin', screen: '/admin', summary: 'Scheduled jobs: schedule, next run, last runs (from poa_api_logs)' }),
  e('POST', '/api/admin/cron/[job]/run', {
    group: 'Admin', access: 'admin', screen: '/admin', summary: '"Run now": start the job’s part 1 (it chains its later parts), recorded as manual',
    details: 'Answers when part 1 is done (about 4 minutes).', writes: ['poa_references.fp_funds', 'poa_app.poa_api_logs'],
  }),
  e('POST', '/api/admin/funds/sync', {
    group: 'Admin', access: 'admin', summary: 'Check every scheme_master fund against FinPrim in one go (~32 min; run locally)',
    calls: ['GET /v2/mf_scheme_plans/cybrillapoa/:isin?expand=mf_scheme,mf_fund (per ISIN)'], writes: ['poa_references.fp_funds'],
  }),
  e('GET', '/api/admin/reports/check', { group: 'Admin', access: 'admin', screen: '/admin/reports', summary: 'The FinPrim report endpoints (Admin → Reports → Overview)' }),
  e('POST', '/api/admin/reports/check', { group: 'Admin', access: 'admin', screen: '/admin/reports', summary: 'Call each report once and say whether it answers (saves nothing)' }),
  e('GET', '/api/admin/reports/[report]', {
    group: 'Admin', access: 'admin', screen: '/admin/reports', summary: 'One report’s saved rows (e.g. purchase-list)',
    query: [{ name: 'run_id', type: 'string', note: 'One saved run (reports kept per run); default the latest' }],
    response: '{ "runs": [ … ], "run_id": "…", "rows": [ … ], "collection": "fp_report_purchase_list" }',
  }),
  e('POST', '/api/admin/reports/[report]', {
    group: 'Admin', access: 'admin', screen: '/admin/reports', summary: 'Run one report with filters and save its rows in poa_reports',
    body: [{ name: 'body', type: 'object', note: 'The report’s filters, as on its FinPrim docs page' }],
    calls: ['POST /v2/transactions/reports/… (FinPrim)'], writes: ['poa_reports.fp_report_*'],
  }),

  // ── Cron ───────────────────────────────────────────────────────────────────────────────────────────────────────────
  e('GET', '/api/cron/funds-sync', {
    group: 'Cron', access: 'cron', summary: 'Nightly check of every fund against FinPrim, in back-to-back parts',
    details: 'Vercel calls it at 12am IST (vercel.json: 30 18 * * * UTC). Each part runs 250 s, then calls this route again (?chain&part&hop&trigger); after 5 parts in a row (Vercel’s 508 limit) it pauses. The resume crons (20, 21, 22 UTC, same path; told apart by the x-vercel-cron-schedule header) or ?resume=1 carry on an unfinished pass. Inactive funds are hidden. Refuses every call when CRON_SECRET is not set.',
    calls: ['GET /v2/mf_scheme_plans/cybrillapoa/:isin?expand=mf_scheme,mf_fund'], writes: ['poa_references.fp_funds', 'poa_app.poa_api_logs', 'poa_app.cron_state'],
  }),

  // ── Standalone lookups (added separately on 22 Dec 2026; the /lookups page is not linked any more) ───────────────
  e('POST', '/api/lookups/[kind]', {
    group: 'Standalone lookups', access: 'user', screen: '/lookups (not linked)', summary: 'Older lookup tester: any phone number, one consent box',
    details: 'Not used by sign-up (that is "Fetch my details"). It breaks Cybrilla’s rules (looks up a number that isn’t the user’s verified one), so delete it before go-live: src/app/lookups, src/app/api/lookups/[kind], src/lib/poa-lookups.ts.',
    body: [{ name: 'phone_number', type: 'string', required: true, note: 'Any 10-digit number' }, { name: 'name', type: 'string', note: 'customer-data only' }, { name: 'consent', type: 'true', required: true, note: '' }],
    calls: ['POST /v2/customer_data_lookups or /v2/bank_account_lookups (POA_LOOKUP_* client)'], writes: ['poa_app.poa_lookup_requests'],
  }),
  e('GET', '/api/lookups/[kind]/[id]', {
    group: 'Standalone lookups', access: 'user', screen: '/lookups (not linked)', summary: 'Older lookup tester: status / result of one lookup',
    errors: ['404 lookup_not_found'], calls: ['GET /v2/…_lookups/:id'],
  }),
]
