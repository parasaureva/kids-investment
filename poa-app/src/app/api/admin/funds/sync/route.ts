import type { NextRequest } from 'next/server'
import { syncFunds, syncNewFunds } from '@/lib/fund-sync'
import { handle, ok } from '@/lib/http'
import { consoleGuard } from '@/lib/fp/store'

// POST /api/admin/funds/sync — checks every scheme_master fund against FinPrim and updates poa_references.fp_funds
// (src/lib/fund-sync.ts; ~32 minutes, so run it locally). Console only (same access as the rest of /api/admin).
// ?new=1 runs the nightly check by hand instead: ISINs added to scheme_master in the last 7 days (or &days=N, 1–60) that
// aren't stored yet. Returns the counts.
export const maxDuration = 300

export const POST = handle(async (req: NextRequest) => {
  await consoleGuard()
  const p = req.nextUrl.searchParams
  if (p.get('new') === '1') {
    const days = Math.min(60, Math.max(1, Math.floor(Number(p.get('days')) || 7)))
    return ok(await syncNewFunds({ days, path: 'cron:/api/admin/funds/sync?new=1' }))
  }
  return ok(await syncFunds())
})
