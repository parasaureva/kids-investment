import type { FlowStep } from './types'

// The investor's path through the app, for the Knowledge tab's "User flow" section (/knowledge/flow).
// Which page comes next is decided in one place: onboardingPath() in src/lib/client.ts.

export const FLOW_DIAGRAM = `Login (mobile + 2 optional lookup boxes + OTP)
   │  boxes ticked → bank lookup → its account holder name → details lookup
   ▼
Funds (browse, no KYC) ── Invest ──▶ PAN details (PAN, name, DOB, email; pre-filled if fetched)
                                        ▼
                                    KYC check
                                        ▼
             Bank account (pre-filled if fetched; real ₹1 check: to do)
                     ┌──────────────────┴──────────────────┐
              KYC-registered                        Not KYC-registered
                     │                                     │
                About you                             About you (+ declaration)
                     │                                     │
                     │                    KYC form: signature → DigiLocker → e-sign
                     │                                     │
                     │                          Wait for KRA approval (recheck)
                     └──────────────────┬──────────────────┘
                                        ▼
            Nominee → investment account (profile + address made automatically)
                                        ▼
                       Ready to invest: lumpsum orders · SIPs (UPI Autopay mandate)`

export const STEPS: FlowStep[] = [
  {
    n: '1', title: 'Login', screen: '/login → /login/verify',
    user: 'Types the mobile number, optionally ticks the two "Fetch my details" boxes, enters the OTP.',
    app: 'Creates the user on first login and sets the session. For a new user with a box ticked: records each consent and starts the bank lookup.',
    apis: ['POST /api/auth/otp/send', 'POST /api/auth/otp/verify'], calls: ['POST /v2/bank_account_lookups'],
    writes: ['poa_app.otp_requests', 'poa_app.sessions', 'poa_user_data.users', 'poa_user_data.consents', 'poa_user_data.lookups'],
    notes: ['Boxes are unticked by default and each has Cybrilla’s exact text (Cybrilla rule).', 'One lookup of each type per mobile number, ever.'],
  },
  {
    n: '2', title: 'Fetch my details', screen: '/kyc (waiting / name question)',
    user: 'Waits a few seconds ("Fetching your details…"). If the bank lookup gave no name, types "Full name as on PAN" or taps "Fill in myself".',
    app: 'The bank lookup’s account holder name + the phone start the details lookup (PAN, DOB, gender, occupation, income, address, email). Details are kept encrypted until sign-up ends.',
    apis: ['GET /api/lookups', 'POST /api/lookups/customer', 'POST /api/lookups/skip'],
    calls: ['GET /v2/bank_account_lookups/:id', 'POST + GET /v2/customer_data_lookups'], writes: ['poa_user_data.lookups'],
    notes: [
      'Our endpoints wrap Cybrilla’s Lookup APIs: the browser never calls Cybrilla (the client secret stays on the server). GET /api/lookups checks the pending lookups with Cybrilla, stores the answer encrypted and returns it mapped to the screens’ fields; POST /api/lookups/customer starts the details lookup with the name the user types; POST /api/lookups/skip drops it ("Fill in myself").',
      'Every number goes to Cybrilla; its sandbox answers with test data and has no list of test numbers.',
      'Until Cybrilla enables it, real numbers get "not available" and fill in themselves.',
    ],
  },
  {
    n: '3', title: 'PAN details', screen: '/kyc',
    user: 'Checks PAN, name, DOB, email (pre-filled and marked "Fetched for you" when fetched; all editable), taps Continue (no consent box: agreed at login; the tap is recorded as kyc_data_consent).',
    app: 'Saves PAN / name / DOB on the user and starts the POA KYC check (KYC readiness with the KRAs, PAN / name / DOB with the Income Tax database).',
    apis: ['POST /api/kyc/start'], calls: ['POST /poa/pre_verifications'],
    writes: ['poa_user_data.users', 'poa_user_data.consents', 'poa_user_data.pre_verifications'],
    notes: [
      'Coming back after KYC is verified (Back from Bank account) shows the details read-only: the check was made on exactly these.',
      'POST /api/kyc/start wraps POA’s pre-verification API: it validates the PAN (and that no other number uses it), records the consent, saves the details and creates the pre-verification.',
    ],
  },
  {
    n: '4', title: 'KYC check', screen: '/kyc/checking',
    user: 'Waits a few seconds while the check started at the PAN step finishes.',
    app: 'Turns POA’s result into the next screen: KYC-registered → bank account; not registered → bank account and About you, then the KYC form; under process → wait for the KRA; mismatch → back to PAN details.',
    apis: ['GET /api/kyc/status', 'POST /api/kyc/recheck'], calls: ['GET /poa/pre_verifications/:id'],
    writes: ['poa_user_data.users', 'poa_user_data.pre_verifications'],
    notes: [
      'GET /api/kyc/status asks POA each time, but only while a check is in progress.',
      'fix_details: back to /kyc with what didn’t match; after fixing, the check runs again.',
      'If KYC can’t be confirmed, the user can still open PAN details, Bank account and About you. The nominee and investing wait until KYC is verified.',
    ],
  },
  {
    n: '5', title: 'Bank account', screen: '/bank',
    todo: 'The real ₹1 check doesn’t work yet. Cybrilla’s sandbox only simulates it: accounts ending 1193 verify, 1515 fail, any other stays pending. It still has to be tested with a real account on Cybrilla’s production API.',
    user: 'Checks the account number, IFSC and type (pre-filled and marked "Fetched for you" from the bank lookup; editable), taps Verify account (no consent box: agreed at login; the tap is recorded as bank_verification), then Continue.',
    app: 'Asks POA to send ₹1 and check the name on the account against the PAN name; a verified account becomes the default.',
    apis: ['POST /api/bank-accounts', 'GET /api/bank-accounts/[id]'], calls: ['POST + GET /poa/pre_verifications'],
    writes: ['poa_user_data.bank_accounts', 'poa_user_data.pre_verifications', 'poa_user_data.users'],
    notes: ['Changing the PAN or name before KYC is verified cancels earlier bank checks (details_changed): the account has to be verified again.', 'Comes after the KYC check, but opens as soon as the PAN is saved. The API itself needs the PAN details saved (409 pan_needed otherwise).', 'The payment mode is asked on About you and copied onto the account there.'],
  },
  {
    n: '6', title: 'About you (page 1 of 2)', screen: '/about',
    user: 'Answers: political exposure, place of birth, source of money, payment mode (UPI / Netbanking); marital status and father’s / spouse’s name (required only if the KYC form is needed). Gender, occupation, income, email and address come pre-filled from the lookups when they were fetched, and stay editable.',
    app: 'GET /api/about pre-fills the page from the user’s Lookup API results (“Fetch my details”, step 2): gender, occupation and income slab from the customer data lookup, its latest email and latest address (split into lines + pincode). Earlier answers win, then the lookup data. Saves the answers once; they feed the KYC form, the FinPrim profile and the bank account. Country of birth is always India.',
    apis: ['GET /api/about', 'POST /api/about'], calls: [], writes: ['poa_user_data.users (about)', 'poa_user_data.consents'],
    notes: [
      'Lookup data is read from poa_user_data.lookups (stored encrypted at step 2), not fetched from Cybrilla again: each lookup can be done only once per number. It is wiped when sign-up ends or after 7 days (src/lib/lookups.ts → lookupPrefill).',
      'Users who need the KYC form also tick its declaration here; their location is read on submit.',
    ],
  },
  {
    n: '7', title: 'KYC form (only if not KYC-registered)', screen: '/kyc/form → /kyc/pending',
    user: 'Uploads a signature, opens DigiLocker (Aadhaar), then e-signs.',
    app: 'The form’s details, occupation and other steps are sent automatically from About you. After e-sign POA submits to the KRA; the app re-checks until it’s approved.',
    apis: ['POST /api/kyc/form', 'PATCH /api/kyc/form', 'POST /api/kyc/form/signature', 'GET /api/kyc/callback/[step]', 'POST /api/kyc/recheck'],
    calls: ['POST/PATCH/GET /poa/kyc_forms', 'POST /poa/kyc_forms/:id/signature'], writes: ['poa_user_data.kyc_details'],
    notes: [
      'Where each endpoint is used: /kyc/form creates the form (POST /api/kyc/form), sends the About-you answers (PATCH) and uploads the signature (POST …/signature). POA sends the browser back to GET /api/kyc/callback/proof after DigiLocker and …/esign after e-sign; it refreshes the form and returns to /kyc/form. POST /api/kyc/recheck starts a new KYC check after the form is submitted (from /kyc/pending and /kyc/checking).',
      'Not a complete KYC on its own. POA’s KYC Forms API is “early access” and covers only: a fresh KYC when the KRA has no record (`kyc_unavailable`), or a modification when the record is on hold / incomplete / legacy.',
      'Resident Indians only, one citizenship. Identity and address proof can only be Aadhaar through DigiLocker, so an investor without Aadhaar / DigiLocker can’t use it.',
      'Rejected or deactivated KYC is not covered: the app shows “contact support” (src/lib/kyc.ts).',
      'It ends at “submitted”: POA sends the e-signed form to the KRA, which still has to approve it (days in production; it can reject). The app re-checks on /kyc/pending until the KYC check passes.',
      'A form expires 7 days after it’s created if the investor doesn’t finish it. Only one open form per PAN.',
      'Sandbox: KRA acceptance is simulated by the PAN (ending in R = rejected); DigiLocker and e-sign need a person.',
    ],
  },
  {
    n: '8', title: 'Nominee + investment account (page 2 of 2)', screen: '/onboarding',
    user: 'Adds a nominee (name, relationship, DOB, contact, guardian for a minor, what statements show) or chooses none, then taps Create my investment account.',
    app: 'Creates the FinPrim investor profile, phone, email and address automatically from About you, then the nominee, bank account and investment account. Fetched lookup data is wiped.',
    apis: ['GET /api/onboarding', 'POST /api/onboarding/[step]'],
    calls: ['POST /v2/investor_profiles, phone_numbers, email_addresses, addresses', 'POST /v2/related_parties', 'POST /v2/bank_accounts', 'POST /v2/mf_investment_accounts'],
    writes: ['poa_user_data.investor_profiles … investment_accounts', 'poa_user_data.users (READY)'],
  },
  {
    n: '9', title: 'Invest', screen: '/funds → /invest/[isin] → /orders/[id] · /sips/[id] · /mandates',
    user: 'Picks a fund, enters an amount (lumpsum) or sets up a SIP with a UPI Autopay mandate, confirms with an OTP, pays.',
    app: 'FinPrim reviews the order, takes the investor’s consent (SEBI two-factor) and the UPI payment; SIP instalments are debited from the mandate by FinPrim itself (payment the day before, debit in NPCI’s hours, up to 3 retries).',
    apis: ['POST /api/orders', 'POST /api/orders/[id]/otp', 'POST /api/orders/[id]/confirm', 'POST /api/mandates', 'POST /api/sips', 'POST /api/sips/[id]/confirm'],
    calls: ['/v2/mf_purchases', '/v2/mf_purchase_plans', '/api/pg/mandates', '/api/pg/payments/*'],
    writes: ['poa_app.fp_purchases', 'poa_app.fp_purchase_plans', 'poa_app.fp_mandates', 'poa_app.fp_payments'],
  },
  {
    n: '10', title: 'Holdings and taking money out', screen: '/holdings → /redeem/[isin] → /redemptions/[id] · /swps/[id]',
    user: 'Sees what they hold, then redeems an amount, units or everything, or starts an SWP (a fixed amount every month). Confirms with an OTP.',
    app: 'Holdings are read live from FinPrim, not stored. FinPrim reviews the redemption or SWP, then takes the investor’s consent; the money goes to the registered bank account. FinPrim makes each SWP payout by itself; no mandate needed.',
    apis: ['GET /api/holdings', 'POST /api/redemptions', 'POST /api/redemptions/[id]/confirm', 'POST /api/swps', 'POST /api/swps/[id]/confirm'],
    calls: ['/api/oms/investment_accounts/:old_id/holdings', '/v2/mf_redemptions', '/v2/mf_redemption_plans'],
    writes: ['poa_app.fp_redemptions', 'poa_app.fp_redemption_plans'],
  },
]
