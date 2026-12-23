// The Knowledge tab's "Runbook" section (/knowledge/runbook): getting the app running on your machine, the nightly
// cron explained, and the jobs that come up while working on the app.

export type Step = { title: string; text: string; code?: string; notes?: string[] }

/** From nothing to the app running on localhost. */
export const SETUP: Step[] = [
  {
    title: 'What you need',
    text: 'Node.js 22 (what the app is built and tested with) with npm, Git, and access to this repository.',
    notes: [
      'Ask Kunal for the values that go in `.env.local`: the MongoDB Atlas connection, the Cybrilla POA and FinPrim sandbox keys, Surplo’s two connection strings, and Surplo’s two certificate files.',
      'These are secrets: keep them in `.env.local` only, never in a commit, a chat or a screenshot.',
    ],
  },
  {
    title: 'Get the code and install',
    text: 'The app is the `poa-app` folder of the repository.',
    code: `git clone <repository URL>
cd <repository folder>/poa-app
npm install`,
  },
  {
    title: 'Fill in the settings',
    text: 'Copy the example file, then fill in every variable marked Required on the Env variables page.',
    code: 'cp -n .env.example .env.local     # -n: never overwrites an existing .env.local',
    notes: [
      'Save Surplo’s two certificate files anywhere on your machine and put their paths in `FUNDS_TLS_CA_FILE` and `MFDATA_TLS_CA_FILE`.',
      'Use the team’s `DATA_ENCRYPTION_KEY`, never a new one: bank account numbers and fetched details in the shared database are encrypted with it, and a different key can’t read them.',
      'Leave `SMS_PROVIDER` empty so you can log in with the test OTP 123456.',
    ],
  },
  {
    title: 'Databases',
    text: 'Nothing to do if you use the team’s sandbox databases: they already exist and are filled. Only for a new, empty MongoDB, create the collections and load the reference tables (both are safe to run again and drop nothing):',
    code: `npm run db:setup     # collections, validators, indexes
npm run refs:seed    # dropdown values (ref_* tables) from master-db/data`,
  },
  {
    title: 'Run it',
    text: 'Start the app and open http://localhost:3000. Pages and API routes reload by themselves when you save a file.',
    code: 'npm run dev',
  },
  {
    title: 'Check it works',
    text: 'Four quick checks:',
    notes: [
      'Env variables page: every Required variable says yes.',
      '/funds lists funds (the app reaches MongoDB and the fund list).',
      'Log in with a fresh test number from the Testing page and OTP 123456, tick both boxes, and go through sign-up (KYC check, About you, bank, nominee). This exercises Cybrilla POA and FinPrim.',
      '/admin opens (no password on your machine) and Admin → Cron Jobs shows the nightly fund check’s last runs.',
    ],
  },
]

/** The commands you'll use while working on it. */
export const COMMANDS: { cmd: string; what: string }[] = [
  { cmd: 'npm run dev', what: 'Run the app on http://localhost:3000' },
  { cmd: 'npm run lint', what: 'ESLint: run before committing' },
  { cmd: 'npm run build', what: 'Production build, also the full type check: must pass before deploying' },
  { cmd: 'npm run docs:check', what: 'Routes and env variables that have no entry in this Knowledge tab yet' },
  { cmd: 'npm run db:setup', what: 'After changing a collection’s fields or indexes in scripts/setup-db.mjs (add --only=users,lookups to limit it)' },
]

/** The nightly fund check, explained for someone new to the app. */
export const CRON = {
  name: 'Nightly fund check',
  why: [
    'The fund list on /funds may only show funds that FinPrim lets us sell through its cybrillapoa gateway. Our list of funds comes from Surplo’s Treasury `scheme_master` (7,635 ISINs), but not all of them are on FinPrim, and FinPrim’s details keep changing: minimum amounts, SIP dates, new fund launches, funds that close or are switched off.',
    'Asking FinPrim on every page view would be slow and would use up FinPrim’s rate limit (5 calls a second in the sandbox). So the app keeps its own copy, `poa_references.fp_funds`, and refreshes it every night. The funds pages, the invest screen’s limits and the SIP options all read that copy.',
    'Why it was built (21 Dec 2026): the list used to be filled once, by hand, and went out of date: new funds never appeared and funds FinPrim had switched off were still shown. A nightly job that only added new funds came first; the same day it became a full re-check of every fund, so changes to existing funds reach the app too.',
  ],
  what: [
    'For each ISIN in scheme_master, ask FinPrim: `GET /v2/mf_scheme_plans/cybrillapoa/:isin?expand=mf_scheme,mf_fund`.',
    'A complete answer is saved as FinPrim sent it: new funds are added, changed funds are updated.',
    'A fund FinPrim marks `active: false` is kept but no longer listed on /funds.',
    'A fund FinPrim doesn’t return (404 or an incomplete answer), or that left scheme_master, is removed.',
    'A timeout or server error is retried; if it still fails, the old row is kept and the ISIN is listed as failed.',
  ],
  parts: 'A full pass takes about 32 minutes: the job uses 80% of FinPrim’s per-second limit (4 calls a second in the sandbox) so the app’s users still get through. Vercel stops any function after 300 seconds, so the pass runs as about 8 parts of 250 seconds (~950 ISINs each). Each part saves where it stopped in `poa_app.cron_state` and calls the cron route again to start the next part. Vercel refuses a function’s 6th call to itself in a row (error 508, “infinite loop detected”: this stopped the pass at part 5 on 21 and 22 Dec), so after 5 parts the chain pauses. Three resume runs (1:30, 2:30, 3:30 am IST) carry on an unfinished pass from where it stopped, 5 more parts each, and do nothing when the pass is already done. A lock in the same row keeps two parts from running at once.',
  facts: [
    ['When', 'Starts every night at 12:00 am IST (vercel.json "30 18 * * *" UTC); resumes "0 20", "0 21", "0 22 * * *" UTC. On Hobby each fires somewhere within its hour'],
    ['Route', 'GET /api/cron/funds-sync, with the header Authorization: Bearer CRON_SECRET (Vercel adds it)'],
    ['Code', 'src/lib/fund-sync.ts (the check), src/app/api/cron/funds-sync/route.ts (the route), src/lib/cron-jobs.ts (Admin page)'],
    ['Reads', 'Surplo scheme_masters.scheme_master (read-only)'],
    ['Writes', 'poa_references.fp_funds; progress in poa_app.cron_state; one summary row per part in poa_app.poa_api_logs'],
    ['Watch it', 'Admin → Cron Jobs: last runs, what each part checked / added / removed / failed, next run, Run now'],
    ['Needs', 'CRON_SECRET in Vercel’s settings. Without it the route refuses every call and the parts can’t start each other'],
  ] as [string, string][],
  local: [
    'Vercel’s cron doesn’t run on your machine, and you don’t need it to: the shared fund list is refreshed by the deployed site every night.',
    'Admin → Cron Jobs → Run now carries on an unfinished pass, or starts a new one (about 4 minutes a part). It only goes on to the later parts if `CRON_SECRET` is also in your `.env.local`.',
  ],
  problems: [
    '“Already running” (409): a part holds the lock. If a part crashed, the lock frees itself after 5½ minutes.',
    'A pass that paused or broke off is carried on by the next resume run (or Run now). The row says why: “paused after 5 parts” is normal; “could not start the next part (answered …)” gives what Vercel answered.',
    'Vercel doesn’t retry a failed cron call and may occasionally skip one; the three resumes cover that. The next night starts a fresh pass from the first ISIN either way.',
    'Many failed ISINs in one part usually means FinPrim was slow or down: look at that part’s row in Admin → Cron Jobs.',
  ],
}

export type Task = { title: string; when: string; steps: string; notes?: string[] }

/** Jobs that come up while working on the app. */
export const TASKS: Task[] = [
  {
    title: 'Look at what an investor did', when: 'Debugging a sign-up or an order',
    steps: `poa_user_data.* (by user_id)  the user, consents, KYC checks, bank accounts, FinPrim profile
poa_app.fp_* (by user_id)     FinPrim's orders, SIPs, payments and mandates of that user
poa_app.poa_api_logs          every Cybrilla / FinPrim call, PAN / phone / account masked`,
  },
  {
    title: 'Test the sign-up again', when: 'After changing a sign-up screen',
    steps: `1. /login: enter any new 10-digit MOBILE number (not a PAN), leave both boxes unticked, OTP 123456
2. Invest → PAN details: type a test PAN, new letters each time: ABCPL3751E (KYC done) or ABCPM3753F (needs the KYC form) → Continue → KYC check
3. Bank: an account number ending 1191–1199, e.g. 50109812341193, IFSC HDFC0001330 → Verify → About you → (KYC form) → Nominee → ready to invest`,
    notes: ['To test Fetch my details, tick both boxes instead (next card). Each mobile number and PAN works once.'],
  },
  {
    title: 'Check a real Lookup answer', when: 'Cybrilla’s sandbox answers since 23 Dec 2026',
    steps: `1. Log in with a new mobile number and tick both boxes
2. Check poa_user_data.lookups: status successful, the fields found
3. Compare what the screens show with the mapping (src/lib/lookups.ts)`,
    notes: ['The bank account Cybrilla returns may not end in 1191–1199; in the sandbox any other ending stays pending at the bank check, so change it.'],
  },
  {
    title: 'After adding an API route or env variable', when: 'Only when you add, rename or remove one',
    steps: `1. New route: describe it in src/lib/knowledge/api.ts (copy a nearby e('METHOD', '/path', {...}) entry)
   New variable: describe it in src/lib/knowledge/env.ts, and add its name (never the value) to .env.example
2. npm run docs:check   → lists anything you forgot; done when it says the Knowledge tab matches the code`,
    notes: ['Why: this Knowledge tab is written by hand, so a new route or variable doesn’t appear here by itself. The app still runs if you skip this; only this handbook goes out of date.'],
  },
]
