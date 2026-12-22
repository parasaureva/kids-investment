import { timingSafeEqual } from 'node:crypto'
import { resumeFundsCheck, runFundsCheckPart, selfOrigin, START_SCHEDULE, SyncBusy } from '@/lib/fund-sync'
import { ApiError, handle, ok } from '@/lib/http'

// GET /api/cron/funds-sync — the daily check of every Treasury scheme_master fund against FinPrim (src/lib/fund-sync.ts).
// Vercel's cron calls it at 12am IST (vercel.json, 30 18 * * * UTC): that is part 1, which starts a new pass. Each part runs
// 250 s and then calls this route again itself (?chain=…&part=N&hop=H&trigger=…) for the next part. Vercel refuses a 6th
// self-call in a row (508), so after 5 parts the chain pauses; the resume crons (vercel.json, same path, other schedules,
// told apart by the x-vercel-cron-schedule header; or ?resume=1 by hand) carry on an unfinished pass for 5 more parts.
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
  const hop = Math.max(1, Math.floor(Number(q.get('hop')) || 1))
  const chain = q.get('chain') ?? undefined
  if (part > 1 && !chain) throw new ApiError(400, 'no_chain', 'A later part needs its chain')
  const schedule = req.headers.get('x-vercel-cron-schedule')
  const resume = !chain && (q.get('resume') === '1' || (!!schedule && schedule !== START_SCHEDULE))
  // Vercel's own cron calls identify themselves as vercel-cron/1.0; later parts carry the first part's trigger along.
  const trigger = part > 1 ? (q.get('trigger') === 'schedule' ? 'schedule' : 'manual')
    : (req.headers.get('user-agent') ?? '').startsWith('vercel-cron') ? 'schedule' : 'manual'
  try {
    if (resume) return ok(await resumeFundsCheck({ origin: selfOrigin(req), trigger }) ?? { resumed: false, reason: 'No unfinished pass: nothing to carry on.' })
    return ok(await runFundsCheckPart({ origin: selfOrigin(req), chain, part, hop, trigger }))
  } catch (e) {
    if (e instanceof SyncBusy) throw new ApiError(409, 'busy', e.message)
    throw e
  }
})
