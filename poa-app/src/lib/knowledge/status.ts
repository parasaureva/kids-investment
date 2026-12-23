import type { StatusItem } from './types'

// What is done and what isn't, for the Knowledge tab's "Status" section (/knowledge/status). Update it as work lands.
// state: done · progress (being built) · blocked (waiting on someone outside) · todo

const s = (title: string, state: StatusItem['state'], note: string, date?: string, owner?: string): StatusItem => ({ title, state, note, date, owner })

export const STATUS: { area: string; items: StatusItem[] }[] = [
  {
    area: 'First: the ONDC signup',
    items: [
      s('A. Complete the ONDC signup on Cybrilla’s platform', 'todo', 'From the call with Cybrilla on 23 Dec 2026: Aureva signs up first, and only then can the whole flow be tested end to end. Ask Cybrilla for the signup link and the documents needed.', undefined, 'Aureva (Paras / team)'),
      s('B. Cybrilla accepts our orders on their end', 'blocked', 'Waits for A. Until then orders stop at “submitted”: no units and no folio.', undefined, 'Cybrilla'),
      s('C. Get these answers from Cybrilla in writing', 'todo', '1) Is the signup needed for sandbox orders too, or only live ones? 2) Will the orders already “submitted” go through, or do we place new ones? 3) Can they give test numbers whose lookup returns a PAN and bank account that pass the sandbox checks? Orders go only through FinPrim’s API (decided 23 Dec 2026), so our own ONDC code, settings and tables were removed.', undefined, 'Cybrilla'),
    ],
  },
  {
    area: 'After the ONDC signup: test in this order',
    items: [
      s('1. One lumpsum order, start to finish', 'todo', 'Sign up a new user, pick a fund, place a UPI order, enter the OTP, pay. Pass: the order goes submitted → successful and shows units, NAV and a folio number. Everything below needs this first. Never happened so far: every sandbox order is still open, cancelled or failed.'),
      s('2. Payments', 'todo', 'Pay by UPI QR / app and by UPI ID. Also try a failed payment, a payment never made (the link expires), and paying from a bank account that isn’t the verified one. Pass: each order shows the right status, and no order is successful without a payment. Paying by netbanking is not built: the app’s payment step is UPI only, although About you asks for a preference.'),
      s('3. Order edge cases', 'todo', 'Wrong or expired OTP, amount below the minimum, cancelling before payment, an order after the fund’s cut-off time or on a holiday (check which day’s NAV it gets), and a second order in the same fund (it should reuse the folio).'),
      s('4. Mandate and first SIP', 'todo', 'Approve a UPI Autopay mandate, start a SIP, enter the OTP. Pass: the mandate is approved, the SIP is active and the instalment dates are right.'),
      s('5. SIP instalments debited automatically', 'todo', 'Wait for an instalment date. Pass: FinPrim makes the instalment and debits it by itself, and it becomes successful with units. Never worked in the sandbox. Then test a failed debit (“Pay again” should appear), skipping an instalment, cancelling the SIP and cancelling the mandate.'),
      s('6. Holdings', 'todo', 'Open /holdings after step 1. Pass: units, folio, amount invested and current value match the order.'),
      s('7. Redemptions (selling)', 'todo', 'From /holdings, redeem by amount, by units, and all units, each with the OTP. Pass: submitted → successful, the money reaches the verified bank account, and the holding goes down. Also try more than is held, and units still in lock-in (ELSS). Only tested against our own stand-in for FinPrim so far.'),
      s('8. SWP (regular withdrawals)', 'todo', 'Start an SWP from a holding, with the OTP. Pass: it becomes active and each instalment sells units and pays the bank account. Then skip an instalment and cancel the SWP. FinPrim’s docs aren’t clear that skipping works for SWPs. Only tested against our own stand-in so far.'),
      s('9. Reports with real data', 'todo', 'Admin → Reports: compare the purchase, redemption and transaction reports with the orders above.'),
      s('10. Fix what the tests find, then update this page', 'todo', 'Change each step above to done, with the date, in src/lib/knowledge/status.ts.'),
      s('11. Lookup APIs in production', 'todo', 'Needs the signup, Cybrilla’s review of the Fetch my details screens, and the production host and keys. Then test with a team member’s own number, with their consent: the details, KYC check and ₹1 bank check should all pass without editing anything.', undefined, 'Aureva, then Cybrilla'),
    ],
  },
  {
    area: 'Sign-up and KYC',
    items: [
      s('Mobile + OTP login', 'done', 'Test login (OTP 123456) until an SMS provider is added.', '17 Dec 2026'),
      s('Fetch my details (Cybrilla Lookup APIs): sandbox', 'done', 'Works in the sandbox for any new mobile number: 15 out of 15 tried returned both bank and personal details. It is Cybrilla’s test data. The PAN and bank account that come back are random, so they usually fail the sandbox KYC and bank checks: to continue, change the PAN to one like ABCPQ3751H and the account number to one ending 1191–1199. Each number works once.', '23 Dec 2026'),
      s('Fetch my details: production', 'todo', 'To be done after the ONDC signup with Cybrilla. See “After the ONDC signup” above, step 11.', undefined, 'Aureva, then Cybrilla'),
      s('Send the personal details lookup only once', 'todo', 'Sometimes the app sends it twice for the same number. Cybrilla usually refuses the second one (“already exists”); the details still come through. Fix in src/lib/lookups.ts (startWaitingCustomer).'),
      s('KYC check (readiness + PAN / name / DOB)', 'done', 'POA pre-verifications, sandbox-tested.', '9 Dec 2026'),
      s('About you (one page of questions)', 'done', 'Marital status / father’s or spouse’s name optional unless the KYC form is needed; country of birth India only.', '22 Dec 2026'),
      s('KYC form for non-KYC users', 'progress', 'Form auto-filled from About you; signature upload tested. One sandbox form went all the way on 17 Dec (signature, DigiLocker, e-sign → submitted); not repeated since the form became auto-filled. Not a complete KYC on its own: POA’s KYC Forms API (early access) only covers some investors and ends at “submitted” to the KRA (see User flow → step 7).', '22 Dec 2026'),
      s('Ask Cybrilla how to KYC everyone the KYC Forms API can’t', 'todo', 'Rejected KYC (Cybrilla’s docs disagree: the pre-verifications page says use a fresh KYC form, the KYC Forms page allows fresh only when the KRA has no record), investors without Aadhaar / DigiLocker, NRIs. Also: does the KRA accept these forms without in-person / video verification (the docs don’t mention it), and how long until a submitted form is approved? Today such investors see “contact support”.', undefined, 'Cybrilla'),
      s('Bank account + ₹1 check', 'todo', 'The bank screen is built, but the real ₹1 check doesn’t work yet: Cybrilla’s sandbox only simulates it (accounts ending 1191–1199 verify, 1515 fail, any other stays pending). To do: test it with a real account on Cybrilla’s production API.', '23 Dec 2026'),
      s('Investor account on FinPrim (profile, address, nominee, investment account)', 'done', 'Profile and address made automatically from About you; nominee is page 2.', '22 Dec 2026'),
      s('Investor data in poa_user_data', 'done', 'users, consents, lookups, KYC checks and forms moved from poa_app.', '22 Dec 2026'),
    ],
  },
  {
    area: 'Investing',
    items: [
      s('Fund list from FinPrim', 'done', 'Every Treasury ISIN checked against FinPrim nightly (cron at 12am IST, back-to-back parts); inactive funds hidden.', '21 Dec 2026'),
      s('Lumpsum orders (FinPrim)', 'progress', 'Built: OTP consent → UPI payment → confirm, up to “submitted”. No sandbox order has reached “successful” yet: after “Simulate payment” the payment shows paid, but FinPrim later fails the order with fp_payment_url_unused (the payment link was never opened). Next: steps A–C, then 1–3 above.', '23 Dec 2026', 'Cybrilla'),
      s('SIPs with UPI Autopay mandates', 'progress', 'Built, sandbox only: mandate → SIP → OTP consent → active. FinPrim makes the instalments overnight by itself, but no automatic debit has succeeded in the sandbox: debits #18 / #19 ended FAILED (fp_payment_expired), and instalments #29–#32 have no debit at all. Next: steps 4–5 above. No real money: mandate approvals and debit results are simulated. The app offers “Pay again” only after a failed debit.', '23 Dec 2026', 'Cybrilla'),
      s('Holdings, redemptions and SWPs', 'progress', 'Endpoints and screens (/holdings, /redeem, /redemptions, /swps) built and tested against a local stand-in for FinPrim. Not proven on FinPrim: no sandbox purchase has reached “successful”, so there is no folio to sell from. Next: steps 6–8 above.', '23 Dec 2026'),
      s('Switches', 'todo', 'Not built in the app.'),
    ],
  },
  {
    area: 'Admin and tooling',
    items: [
      s('Admin: Cron Jobs, Reports', 'done', 'Behind a sign-in on the deployed site: CONSOLE_EMAIL + CONSOLE_PASSWORD, both set in Vercel.', '22 Dec 2026'),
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
      s('Test DigiLocker and e-sign again by hand', 'todo', 'Log in with a new mobile number, type a PAN like ABCPM3753F and go through the KYC form links (worked once, 17 Dec).'),
    ],
  },
]
