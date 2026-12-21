import { checkReports, REPORT_ENDPOINTS } from '@/lib/report-check'
import { consoleGuard } from '@/lib/fp/store'
import { handle, ok } from '@/lib/http'

// GET  /api/admin/reports/check — the report endpoints (for Admin → Reports → Overview).
// POST /api/admin/reports/check — calls each once and says whether it answers. Saves no report rows.
export const GET = handle(async () => {
  await consoleGuard()
  return ok({ endpoints: REPORT_ENDPOINTS })
})

export const POST = handle(async () => {
  await consoleGuard()
  return ok({ endpoints: REPORT_ENDPOINTS, ...(await checkReports()) })
})
