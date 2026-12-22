// Shapes of the Knowledge tab's content (/knowledge). The content itself is in the other files of this folder:
// edit them like any code, and run `npm run docs:check` to find routes or env variables that have no entry yet.

export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

/** Who may call an endpoint. */
export type Access =
  | 'public'   // anyone
  | 'user'     // logged-in investor (session cookie from OTP login)
  | 'admin'    // Admin pages: open in development, email + CONSOLE_PASSWORD sign-in on the deployed sandbox site (src/proxy.ts)
  | 'cron'     // Authorization: Bearer CRON_SECRET
  | 'partner'  // called by Cybrilla POA / the ONDC registry, signed
  | 'browser'  // the investor's browser, sent back by POA after DigiLocker / e-sign / a form

export type Field = { name: string; type: string; required?: boolean; note: string }

export type Endpoint = {
  method: Method
  path: string            // as the route folder: /api/bank-accounts/[id]
  group: string
  access: Access
  summary: string         // one line
  details?: string        // a few sentences: when it's used, what happens
  screen?: string         // the page that calls it
  query?: Field[]
  body?: Field[]
  response?: string       // short example, JSON
  errors?: string[]       // "409 kyc_not_started: …"
  calls?: string[]        // Cybrilla / FinPrim / ONDC calls it makes
  writes?: string[]       // collections it changes
}

export type EnvVar = {
  name: string
  group: string
  need: 'required' | 'optional' | 'deploy' | 'ondc' // deploy = only on Vercel; ondc = needed for ONDC orders
  purpose: string
  example?: string
  source?: string         // where to get the value
  secret?: boolean
  /** Another name that does the same job; either one counts as set (e.g. a certificate as a file path locally, as text on Vercel). */
  alt?: string
}

export type StatusItem = { title: string; state: 'done' | 'progress' | 'blocked' | 'todo'; date?: string; note: string; owner?: string }

export type FlowStep = {
  n: string
  title: string
  screen: string
  user: string            // what the investor does
  app: string             // what happens behind it
  apis: string[]          // our endpoints
  calls: string[]         // Cybrilla / FinPrim calls
  writes: string[]        // collections
  notes?: string[]        // rules, edge cases
}

export type Collection = { name: string; what: string; writtenBy: string }
export type Database = { name: string; env?: string /* the connection-string variable it is on */; purpose: string; readOnly?: boolean; collections: Collection[] }
