import { handle, ok } from '@/lib/http'
import { consoleGuard } from '@/lib/fp/store'
import { collectAllDue } from '@/lib/sips'

// POST /api/admin/sips/collect — every user's active SIPs: debit unpaid instalments from their mandates. Console only
// (password in production, src/proxy.ts). A daily cron can call this later, like /api/cron/funds-sync.
export const maxDuration = 300

export const POST = handle(async () => {
  await consoleGuard()
  return ok(await collectAllDue())
})
