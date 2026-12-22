// Sandbox test data, for the Knowledge tab's "Testing" section (/knowledge/testing).
// Sources: https://poa.cybrilla.com/docs/api#testing-in-sandbox, …/pre-verifications#testing, src/lib/lookup-sandbox.ts.

export type TestGroup = { title: string; note?: string; rows: { value: string; result: string }[] }

export const TEST_DATA: TestGroup[] = [
  {
    title: 'Login',
    note: 'Test login is on until SMS_PROVIDER is set: any mobile number starting 6–9 works and no SMS is sent.',
    rows: [{ value: 'OTP 123456', result: 'Logs in any number (or TEST_LOGIN_CODE). The login screens show it with a "Use it" button.' }],
  },
  {
    title: 'Fetch my details (sandbox simulator)',
    note: 'Until Cybrilla enables the Lookup APIs, mobile numbers with these last 4 digits get made-up answers shaped like Cybrilla’s (src/lib/lookup-sandbox.ts). Tick both boxes on /login. Each number works once (Cybrilla allows one lookup per number): use a new prefix each time.',
    rows: [
      { value: '…3751 (e.g. 98765x3751)', result: 'Details found, PAN ????P3751? → KYC check passes, no KYC form. Bank account ending 1193, HDFC0001330, savings.' },
      { value: '…3753', result: 'Details found, PAN ????P3753? → needs the KYC form (signature, DigiLocker, e-sign).' },
      { value: '…0000', result: 'Nothing found: the KYC screen asks for the name, then the form is empty.' },
      { value: 'Only the details box', result: 'No name from the bank: the KYC screen asks "Full name as on PAN", then fetches.' },
      { value: 'No boxes', result: 'Empty KYC form (the user types everything).' },
    ],
  },
  {
    title: 'PAN (KYC check)',
    note: 'X = any letter, N = any digit. The 4th letter is P (individual).',
    rows: [
      { value: 'XXXPX3751X', result: 'KYC-registered: goes straight on' },
      { value: 'XXXPX3753X', result: 'Not KYC-registered: fresh KYC form' },
      { value: 'XXXPINNNNX (5th letter I)', result: 'Invalid PAN' },
      { value: 'XXXPANNNNX (5th letter A)', result: 'PAN not linked to Aadhaar' },
      { value: 'XXXPXNNNNR (ends in R)', result: 'KYC form: the KRA rejects it' },
    ],
  },
  {
    title: 'Bank account (₹1 check)',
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
      { value: '9876503751', result: 'Ready to invest (fetched details, KYC-registered, bank verified)' },
      { value: '9876533751', result: 'Ready to invest, no nominee' },
      { value: '9100023753', result: 'Waiting on the KYC form (signature step)' },
    ],
  },
]
