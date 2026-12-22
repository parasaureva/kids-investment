import { appDb } from './db'
import { resumeFundsCheck, runFundsCheckPart, START_SCHEDULE } from './fund-sync'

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
  description: 'Every ISIN in Treasury scheme_master is checked with FinPrim Fund Scheme V2, once a day, all in one go: a Vercel function may only run 300 s, so the pass is split into parts of about 4 minutes that run one after the other (each starts the next), about 8 parts. Vercel refuses a function’s 6th call to itself in a row, so after 5 parts the pass pauses and a resume run (1:30, 2:30 and 3:30 am IST, each within its hour) carries on from where it stopped; a resume with nothing left to do does nothing. A fund FinPrim returns completely is stored or updated (new funds are added; a fund that turns inactive is kept but no longer listed); a fund FinPrim no longer returns, or that left scheme_master, is removed.',
  schedules: [START_SCHEDULE],
  schedule_text: 'Daily at 12:00 am IST, resumes 1:30–3:30 am if unfinished',
  route: '/api/cron/funds-sync',
  reads: 'scheme_masters.scheme_master',
  writes: 'poa_references.fp_funds',
  logFilter: { service: 'cron', $or: [{ 'request.job': 'funds-sync' }, { path: { $in: ['cron:/api/cron/funds-sync', 'cron:/api/admin/funds/sync?new=1', 'cron:/api/admin/cron/funds-sync/run'] } }] },
  // Run now carries on an unfinished pass; with none, it starts a new one.
  run: async (origin) => await resumeFundsCheck({ origin, path: 'cron:/api/admin/cron/funds-sync/run', trigger: 'manual' })
    ?? runFundsCheckPart({ origin, path: 'cron:/api/admin/cron/funds-sync/run', trigger: 'manual' }),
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
  /** The pass this part belongs to (its first part's start time), and how many parts in a row this start had run. */
  chain: string | null; hop: number | null
  /** The pass paused after PARTS_PER_START parts and waits for the next resume (not an error). */
  waiting: string | null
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
    waiting: typeof res.waiting === 'string' ? res.waiting : null,
    chain: typeof req.chain === 'string' ? req.chain : null, hop: typeof req.hop === 'number' ? req.hop : null,
  }
}

/** One pass through every ISIN: its parts' rows put together. What the Run history table shows, one row each. */
type PassState = 'complete' | 'running' | 'paused' | 'unfinished' | 'failed'
type Pass = {
  id: string; kind: 'all' | 'new'; trigger: Run['trigger']; started_at: string; last_at: string; state: PassState
  /** Why it isn't complete (paused, stopped, error), in words. */
  note: string | null
  parts: Run[]; took_ms: number; checked: number; pass_done: number | null; isins_total: number | null; stored: number | null
  added: string[]; removed: string[]; left_scheme_master: string[]; became_inactive: string[]; became_active: string[]
  not_on_finprim: number; failed: string[]; incomplete: string[]
}

const PART_MAX_MS = 6 * 60_000 // a part reports within 300 s; longer than this and the next one isn't coming
const all = (parts: Run[], k: 'added' | 'removed' | 'left_scheme_master' | 'became_inactive' | 'became_active' | 'failed' | 'incomplete') =>
  [...new Set(parts.flatMap((p) => p[k]))]

/** Groups part rows (newest first) into passes (newest first). Test rows from before passes were chained (21 Dec 2026,
 *  no chain) are left out: they were one-off checks, not passes. */
function passesOf(runs: Run[], now: Date, limit: number): Pass[] {
  const groups = new Map<string, Run[]>()
  for (const r of runs) {
    if (!r.chain) continue
    groups.set(r.chain, [...(groups.get(r.chain) ?? []), r])
  }
  return [...groups.entries()].slice(0, limit).map(([id, rows], i) => {
    const parts = [...rows].sort((a, b) => a.at.localeCompare(b.at))
    const first = parts[0], last = parts[parts.length - 1]
    const newest = i === 0
    let state: PassState, note: string | null = null
    if (parts.some((p) => p.pass_completed)) {
      state = 'complete'
    } else if (last.error || last.status === 'failed') {
      state = 'failed'; note = last.error ?? 'The part failed.'
    } else if (last.waiting) {
      state = newest ? 'paused' : 'unfinished'
      note = newest ? `Paused after part ${last.part}: ${last.waiting}.` : `Paused after part ${last.part}, then a newer pass started.`
    } else if (last.stopped) {
      state = 'unfinished'; note = `Stopped after part ${last.part}: ${last.stopped}.`
    } else if (newest && now.getTime() - new Date(last.at).getTime() < PART_MAX_MS) {
      state = 'running'; note = `Part ${(last.part ?? 0) + 1} is running.`
    } else {
      state = 'unfinished'; note = `Part ${(last.part ?? 0) + 1} never reported back.`
    }
    return {
      // The chain id is the first part's start time; a row's own time is when that part finished.
      id, kind: first.kind, trigger: first.trigger, started_at: Number.isNaN(Date.parse(id)) ? first.at : id, last_at: last.at, state, note, parts,
      took_ms: parts.reduce((t, p) => t + (p.took_ms ?? 0), 0), checked: parts.reduce((t, p) => t + (p.checked ?? 0), 0),
      pass_done: last.pass_done, isins_total: last.isins_total, stored: last.stored,
      added: all(parts, 'added'), removed: all(parts, 'removed'), left_scheme_master: all(parts, 'left_scheme_master'),
      became_inactive: all(parts, 'became_inactive'), became_active: all(parts, 'became_active'),
      not_on_finprim: parts.reduce((t, p) => t + p.not_on_finprim, 0), failed: all(parts, 'failed'), incomplete: all(parts, 'incomplete'),
    }
  })
}

/** Every job with its schedule, last run, whether the last scheduled run was missed, and its recent runs. */
export async function cronJobs() {
  const logs = (await appDb()).collection('poa_api_logs')
  const now = new Date()
  return Promise.all(JOBS.map(async (job) => {
    // ~8 part rows a night: 150 rows cover the last 10 passes with room to spare.
    const runs = (await logs.find(job.logFilter).sort({ created_at: -1 }).limit(150).toArray()).map(runView)
    const passes = passesOf(runs, now, 10)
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
    return { ...info, next_run: next.toISOString(), last_slot: previous.toISOString(), missed, last_run: runs[0] ?? null, last_scheduled_run: lastScheduled,
      passes, last_complete: passes.find((p) => p.state === 'complete' && p.kind === 'all')?.last_at ?? null }
  }))
}

export async function runJobNow(id: string, origin: string) {
  const job = JOBS.find((j) => j.id === id)
  if (!job) return null
  return job.run(origin)
}
