import { timingSafeEqual } from 'node:crypto'
import { runFundsCheckPart, selfOrigin, SyncBusy } from '@/lib/fund-sync'
import { ApiError, handle, ok } from '@/lib/http'

// GET /api/cron/funds-sync — the daily check of every Treasury scheme_master fund against FinPrim (src/lib/fund-sync.ts).
// Vercel's cron calls it at 12am IST (vercel.json, 30 18 * * * UTC): that is part 1, which starts a new pass. Each part runs
// 250 s and then calls this route again itself (?chain=…&part=N&trigger=…) for the next part, until every ISIN is checked.
// Each part's summary is a row in poa_app.poa_api_logs with path cron:/api/cron/funds-sync.
// Every call needs "Authorization: Bearer <CRON_SECRET>" (Vercel's cron sends it; so do the parts); without CRON_SECRET
// set, this route refuses every call.
export const maxDuration = 300

export const GET = handle(async (req: Request) => {
  const secret = process.env.CRON_SECRET
  const given = Buffer.from(req.headers.get('authorization') ?? '')
  const want = Buffer.from(`Bearer ${secret}`)
  if (!secret || given.length !== want.length || !timingSafeEqual(given, want)) throw new ApiError(401, 'unauthorized', 'Not allowed')
  const q = new URL(req.url).searchParams
  const part = Math.max(1, Math.floor(Number(q.get('part')) || 1))
  const chain = q.get('chain') ?? undefined
  if (part > 1 && !chain) throw new ApiError(400, 'no_chain', 'A later part needs its chain')
  // Vercel's own cron calls identify themselves as vercel-cron/1.0; later parts carry the first part's trigger along.
  const trigger = part > 1 ? (q.get('trigger') === 'schedule' ? 'schedule' : 'manual')
    : (req.headers.get('user-agent') ?? '').startsWith('vercel-cron') ? 'schedule' : 'manual'
  try {
    return ok(await runFundsCheckPart({ origin: selfOrigin(req), chain, part, trigger }))
  } catch (e) {
    if (e instanceof SyncBusy) throw new ApiError(409, 'busy', e.message)
    throw e
  }
})
