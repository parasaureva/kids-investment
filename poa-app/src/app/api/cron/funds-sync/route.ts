import { timingSafeEqual } from 'node:crypto'
import { syncNewFunds } from '@/lib/fund-sync'
import { ApiError, handle, ok } from '@/lib/http'

// GET /api/cron/funds-sync — the nightly fund check (vercel.json crons, 30 18 * * * UTC = 12am IST).
// Checks only ISINs surplo added to Treasury scheme_master in the last 7 days that aren't in poa_references.fp_funds yet,
// and stores those FinPrim returns completely (src/lib/fund-sync.ts syncNewFunds). Each run's summary is a row in
// poa_app.poa_api_logs with path cron:/api/cron/funds-sync.
// Vercel cron sends "Authorization: Bearer <CRON_SECRET>"; without CRON_SECRET set, this route refuses every call.
export const maxDuration = 300

export const GET = handle(async (req: Request) => {
  const secret = process.env.CRON_SECRET
  const given = Buffer.from(req.headers.get('authorization') ?? '')
  const want = Buffer.from(`Bearer ${secret}`)
  if (!secret || given.length !== want.length || !timingSafeEqual(given, want)) throw new ApiError(401, 'unauthorized', 'Not allowed')
  return ok(await syncNewFunds())
})
