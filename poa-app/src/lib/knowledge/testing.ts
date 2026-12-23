// Sandbox test data, for the Knowledge tab's "Testing" section (/knowledge/testing).
// Sources: https://poa.cybrilla.com/docs/api#testing-in-sandbox, …/pre-verifications#testing, …/perform-bank-account-verification/#testing.

export type TestGroup = { title: string; note?: string; rows: { value: string; result: string }[] }

export const TEST_DATA: TestGroup[] = [
  {
    title: 'Login',
    note: 'Test login is on until SMS_PROVIDER is set: any mobile number starting 6–9 works and no SMS is sent.',
    rows: [{ value: 'OTP 123456', result: 'Logs in any number. The login screens show it with a "Use it" button.' }],
  },
  {
    title: 'Fetch my details (Cybrilla Lookup APIs)',
    note: 'Every mobile number goes to Cybrilla’s sandbox, which answers with test data (Cybrilla, 23 Dec 2026). It gives no list of test numbers. Tick both boxes on /login. Each number works once: use a new one each time.',
    rows: [
      { value: 'Any new 10-digit mobile number', result: 'Worked for all 15 numbers tried on 23 Dec 2026. What comes back is Cybrilla’s choice: the PAN may not be a KYC test PAN and the bank account may not pass the check. Both can be edited.' },
    ],
  },
  {
    title: 'PAN (KYC check)',
    note: 'X = any letter, N = any digit. The 4th letter is P (individual).',
    rows: [
      { value: 'PAN XXXPX3751X', result: 'KYC-registered: goes straight on' },
      { value: 'PAN XXXPX3753X', result: 'Not KYC-registered: fresh KYC form' },
      { value: 'PAN XXXPINNNNX (5th letter I)', result: 'Invalid PAN' },
      { value: 'PAN XXXPANNNNX (5th letter A)', result: 'PAN not linked to Aadhaar' },
      { value: 'PAN XXXPXNNNNR (ends in R)', result: 'KYC form: the KRA rejects it' },
    ],
  },
  {
    title: 'Bank account (₹1 check)',
    note: 'Simulated by Cybrilla’s sandbox: no real ₹1 is sent. Any other account number stays pending forever.',
    rows: [
      { value: 'Account ending 1193', result: 'Verifies' },
      { value: 'Account ending 1515', result: 'Fails' },
      { value: 'IFSC HDFC0001330', result: 'Sandbox test branch' },
    ],
  },
  {
    title: 'Payments, mandates, SIPs',
    note: 'The order, SIP and mandate pages show sandbox-only buttons (FP_SANDBOX=true).',
    rows: [
      { value: 'Simulate payment', result: 'POST /api/orders/[id]/simulate SUCCESS | FAILED' },
      { value: 'Simulate mandate', result: 'POST /api/mandates/[id]/simulate APPROVED | REJECTED' },
      { value: 'Next instalment now', result: 'POST /api/sips/[id]/instalments, then …/[pid]/pay (debit by hand, sandbox only), then …/[pid]/simulate' },
    ],
  },
  {
    title: 'Ready-made test users',
    note: 'Already through sign-up in the sandbox (log in with OTP 123456).',
    rows: [
      { value: 'Mobile 9876503751', result: 'Ready to invest (fetched details, KYC-registered, bank verified)' },
      { value: 'Mobile 9876533751', result: 'Ready to invest, no nominee' },
      { value: 'Mobile 9100023753', result: 'Waiting on the KYC form (signature step)' },
    ],
  },
]
