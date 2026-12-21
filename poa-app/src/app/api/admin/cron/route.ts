import { cronJobs } from '@/lib/cron-jobs'
import { consoleGuard } from '@/lib/fp/store'
import { handle, ok } from '@/lib/http'

// GET /api/admin/cron — the scheduled jobs for Admin → Cron Jobs: schedule, next run, last run, recent runs
// (from poa_app.poa_api_logs). Same access as the rest of /api/admin (src/proxy.ts: password in production).
export const GET = handle(async () => {
  await consoleGuard()
  return ok({ jobs: await cronJobs() })
})
