import { appDb } from './db'
import { runFundsCheckPart } from './fund-sync'

// Admin → Cron Jobs (src/app/admin/page.tsx): the app's scheduled jobs, read from their run rows in poa_app.poa_api_logs
// (service: 'cron'). The schedule itself is vercel.json "crons"; keep JOBS in step with it.

type Job = {
  id: string; name: string; description: string
  /** UTC cron expressions, as in vercel.json: minute hour * * * (daily jobs only). */
  schedules: string[]; schedule_text: string; route: string; reads: string; writes: string
  /** Matches this job's rows in poa_api_logs, old and new. */
  logFilter: Record<string, unknown>
  /** Starts the job now; `origin` is where it calls itself for later parts. */
  run: (origin: string) => Promise<unknown>
}

export const JOBS: Job[] = [{
  id: 'funds-sync',
  name: 'Fund list check',
  description: 'Every ISIN in Treasury scheme_master is checked with FinPrim Fund Scheme V2, once a day, all in one go: a Vercel function may only run 300 s, so the pass is split into parts of about 4 minutes that run one after the other (each starts the next) until every fund is checked, about 9 parts. A fund FinPrim returns completely is stored or updated (new funds are added; a fund that turns inactive is kept but no longer listed); a fund FinPrim no longer returns, or that left scheme_master, is removed.',
  schedules: ['30 18 * * *'],
  schedule_text: 'Daily at 12:00 am IST',
  route: '/api/cron/funds-sync',
  reads: 'scheme_masters.scheme_master',
  writes: 'poa_references.fp_funds',
  logFilter: { service: 'cron', $or: [{ 'request.job': 'funds-sync' }, { path: { $in: ['cron:/api/cron/funds-sync', 'cron:/api/admin/funds/sync?new=1', 'cron:/api/admin/cron/funds-sync/run'] } }] },
  run: (origin) => runFundsCheckPart({ origin, path: 'cron:/api/admin/cron/funds-sync/run', trigger: 'manual' }),
}]

/** The last and next time any of the daily "m h * * *" (UTC) schedules falls, around `now`. */
function slots(schedules: string[], now: Date) {
  const day = 86_400_000
  const each = schedules.map((schedule) => {
    const [m, h] = schedule.split(' ').map(Number)
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m)
    const next = today > now.getTime() ? today : today + day
    return { previous: next - day, next }
  })
  return { previous: new Date(Math.max(...each.map((e) => e.previous))), next: new Date(Math.min(...each.map((e) => e.next))) }
}

type Run = {
  at: string; trigger: 'schedule' | 'manual'; status: 'success' | 'partial' | 'failed'; took_ms: number | null
  /** Runs from before 21 Dec 2026 only checked new ISINs ("new"); later ones are part of the full check ("all"). */
  kind: 'all' | 'new'; checked: number | null; added: string[]; removed: string[]; became_inactive: string[]; became_active: string[]
  not_on_finprim: number; incomplete: string[]; failed: string[]; left_scheme_master: string[]
  pass_done: number | null; isins_total: number | null; pass_completed: boolean; stored: number | null; error: string | null
  /** Which part of the day's pass, and why the chain stopped early if it did. */
  part: number | null; stopped: string | null
}

function runView(r: Record<string, unknown>): Run {
  const req = (r.request ?? {}) as Record<string, unknown>
  const res = (r.response ?? {}) as Record<string, unknown>
  const list = (k: string) => (Array.isArray(res[k]) ? res[k] as string[] : [])
  const num = (k: string) => (typeof res[k] === 'number' ? res[k] as number : null)
  const error = (r.error as string | null) ?? null
  const failed = list('failed')
  // Rows from before runs were labelled (21 Dec 2026) were all manual tests: the first scheduled run came after.
  const trigger = req.trigger === 'schedule' ? 'schedule' : 'manual'
  const kind = req.window_days !== undefined || 'new_isins' in res ? 'new' : 'all'
  return {
    at: (r.created_at as Date).toISOString(), trigger, kind,
    status: error || r.http_status !== 200 ? 'failed' : failed.length || num('carried_over') || res.stopped ? 'partial' : 'success',
    took_ms: (r.duration_ms as number) ?? null, checked: num('checked'), added: list('added'), removed: list('removed'),
    became_inactive: list('became_inactive'), became_active: list('became_active'),
    // Old runs listed the 404 ISINs; new runs count them.
    not_on_finprim: num('not_on_finprim') ?? list('not_on_finprim').length,
    incomplete: list('incomplete'), failed, left_scheme_master: list('left_scheme_master'),
    pass_done: num('pass_done'), isins_total: num('isins_total'), pass_completed: res.pass_completed === true, stored: num('stored'), error,
    part: typeof req.part === 'number' ? req.part : null, stopped: typeof res.stopped === 'string' ? res.stopped : null,
  }
}

/** Every job with its schedule, last run, whether the last scheduled run was missed, and its recent runs. */
export async function cronJobs() {
  const logs = (await appDb()).collection('poa_api_logs')
  const now = new Date()
  return Promise.all(JOBS.map(async (job) => {
    const runs = (await logs.find(job.logFilter).sort({ created_at: -1 }).limit(30).toArray()).map(runView)
    const { previous, next } = slots(job.schedules, now)
    const lastScheduled = runs.find((r) => r.trigger === 'schedule') ?? null
    // Vercel Hobby starts a daily cron somewhere within its hour, so only call it missed an hour after the slot.
    // Missed only counts once Vercel has run the current schedule at least once (the every-fund check, kind "all"),
    // so slots from before it was deployed, or on a local server, aren't reported.
    const firstScheduled = [...runs].reverse().find((r) => r.trigger === 'schedule' && r.kind === 'all')
    const missed = !!firstScheduled && new Date(firstScheduled.at) < previous && now.getTime() > previous.getTime() + 65 * 60_000
      && (!lastScheduled || new Date(lastScheduled.at) < previous)
    const info = { id: job.id, name: job.name, description: job.description, schedules: job.schedules, schedule_text: job.schedule_text,
      route: job.route, reads: job.reads, writes: job.writes }
    return { ...info, next_run: next.toISOString(), last_slot: previous.toISOString(), missed, last_run: runs[0] ?? null, last_scheduled_run: lastScheduled, runs }
  }))
}

export async function runJobNow(id: string, origin: string) {
  const job = JOBS.find((j) => j.id === id)
  if (!job) return null
  return job.run(origin)
}
