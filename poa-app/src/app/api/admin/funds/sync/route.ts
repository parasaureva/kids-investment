import { syncFunds } from '@/lib/fund-sync'
import { handle, ok } from '@/lib/http'
import { consoleGuard } from '@/lib/fp/store'

// POST /api/admin/funds/sync — checks every scheme_master fund against FinPrim in one go and updates poa_references.fp_funds
// (src/lib/fund-sync.ts; ~32 minutes, so run it locally). Console only (same access as the rest of /api/admin).
// The scheduled check does the same work in parts (GET /api/cron/funds-sync, Admin → Cron Jobs → Run now). Returns the counts.
export const maxDuration = 300

export const POST = handle(async () => {
  await consoleGuard()
  return ok(await syncFunds())
})
