import type { StatusItem } from './types'

// What is done and what isn't, for the Knowledge tab's "Status" section (/knowledge/status). Update it as work lands.
// state: done · progress (being built) · blocked (waiting on someone outside) · todo

const s = (title: string, state: StatusItem['state'], note: string, date?: string, owner?: string): StatusItem => ({ title, state, note, date, owner })

export const STATUS: { area: string; items: StatusItem[] }[] = [
  {
    area: 'Sign-up and KYC',
    items: [
      s('Mobile + OTP login', 'done', 'Test login (OTP 123456) until an SMS provider is added.', '17 Dec 2026'),
      s('Fetch my details (Cybrilla Lookup APIs)', 'blocked', 'Built: consent boxes on /login, bank lookup → name → details lookup, pre-fill on every screen, encrypted storage, sandbox simulator. Cybrilla answers "Partner is not whitelisted for ZTO usage" until it enables the endpoints for Aureva Wealth (HDFC approved; Paras said it will start).', '22 Dec 2026', 'Cybrilla (Paras)'),
      s('KYC check (readiness + PAN / name / DOB)', 'done', 'POA pre-verifications, sandbox-tested.', '9 Dec 2026'),
      s('About you (one page of questions)', 'done', 'Marital status / father’s or spouse’s name optional unless the KYC form is needed; country of birth India only.', '22 Dec 2026'),
      s('KYC form for non-KYC users', 'progress', 'Form auto-filled from About you; signature upload tested. DigiLocker and e-sign need a person to test by hand. Not a complete KYC on its own: POA’s KYC Forms API (early access) only covers some investors and ends at “submitted” to the KRA (see User flow → step 5).', '22 Dec 2026'),
      s('Ask Cybrilla how to KYC everyone the KYC Forms API can’t', 'todo', 'Rejected or deactivated KYC, investors without Aadhaar / DigiLocker, NRIs. Also: does the KRA accept these forms without in-person / video verification (the docs don’t mention it), and how long until a submitted form is approved? Today such investors see “contact support”.', undefined, 'Cybrilla (Paras)'),
      s('Bank account + ₹1 check', 'done', 'Pre-filled from the bank lookup; NRE / NRO not offered.', '22 Dec 2026'),
      s('Investor account on FinPrim (profile, address, nominee, investment account)', 'done', 'Profile and address made automatically from About you; nominee is page 2.', '22 Dec 2026'),
      s('Investor data in poa_user_data', 'done', 'users, consents, lookups, KYC checks and forms moved from poa_app.', '22 Dec 2026'),
    ],
  },
  {
    area: 'Investing',
    items: [
      s('Fund list from FinPrim', 'done', 'Every Treasury ISIN checked against FinPrim nightly (cron at 12am IST, back-to-back parts); inactive funds hidden.', '21 Dec 2026'),
      s('Lumpsum orders (FinPrim)', 'done', 'OTP consent → UPI payment → confirm; sandbox simulate buttons.', '18 Dec 2026'),
      s('SIPs with UPI Autopay mandates', 'done', 'Sandbox only: mandate → SIP → OTP consent → active. FinPrim makes each instalment and starts its mandate debit by itself (seen in the sandbox: instalments made overnight, debits #18 / #19 started at 3 AM). No real money: mandate approvals and debit results are simulated. The app shows the debits and offers “Pay again” only after a failed one.', '22 Dec 2026'),
      s('Redemptions, switches', 'todo', 'Not built in the app.'),
    ],
  },
  {
    area: 'Admin and tooling',
    items: [
      s('Admin: Cron Jobs, Reports', 'done', 'Behind a sign-in on the deployed site: CONSOLE_EMAIL (default paras@ziphire.in) + CONSOLE_PASSWORD.', '22 Dec 2026'),
      s('Knowledge tab', 'done', 'This handbook. Run npm run docs:check after adding routes or env variables.', '22 Dec 2026'),
      s('Deploy on Vercel (sandbox)', 'done', '', '17 Dec 2026'),
    ],
  },
  {
    area: 'Before go-live',
    items: [
      s('Real SMS for OTPs', 'todo', 'Add a provider (e.g. MSG91) and set SMS_PROVIDER: this turns test login off.'),
      s('Remove the standalone /lookups tester', 'todo', 'src/app/lookups, src/app/api/lookups/[kind], src/lib/poa-lookups.ts: it looks up any number, which Cybrilla’s rules forbid.'),
      s('Cybrilla review of the Fetch my details screens', 'todo', 'Required by Cybrilla before Lookup APIs go live (consent texts, unticked boxes, once per number).', undefined, 'Cybrilla'),
      s('Production credentials and hosts', 'todo', 'POA / FinPrim production keys, production Lookup host; FP_SANDBOX off.'),
      s('Test DigiLocker and e-sign by hand', 'todo', 'Use a …3753 test number and go through the KYC form links.'),
    ],
  },
]
