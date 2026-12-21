import { runJobNow } from '@/lib/cron-jobs'
import { selfOrigin, SyncBusy } from '@/lib/fund-sync'
import { consoleGuard } from '@/lib/fp/store'
import { ApiError, handle, ok } from '@/lib/http'

// POST /api/admin/cron/[job]/run — "Run now" on Admin → Cron Jobs: starts the same work as the scheduled run (part 1, which
// then starts the later parts itself), recorded as manual. Answers when part 1 is done (~4 min).
export const maxDuration = 300

export const POST = handle(async (req: Request, ctx: RouteContext<'/api/admin/cron/[job]/run'>) => {
  await consoleGuard()
  const { job } = await ctx.params
  let result
  try {
    result = await runJobNow(job, selfOrigin(req))
  } catch (e) {
    if (e instanceof SyncBusy) throw new ApiError(409, 'busy', e.message)
    throw e
  }
  if (result === null) throw new ApiError(404, 'not_found', 'No such job')
  return ok({ result })
})
