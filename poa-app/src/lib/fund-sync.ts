import type { Collection } from 'mongodb'
import { appDb, fundsDb, referencesDb } from './db'
import { fpRaw, type RateLimit } from './finprim'

// The fund list: poa_references.fp_funds. For every ISIN in Treasury → scheme_masters.scheme_master (16,095 rows =
// 7,635 ISINs; a fund has 2–4 scheme codes), FinPrim's Fund Scheme V2 is called once:
//   GET /v2/mf_scheme_plans/cybrillapoa/:isin?expand=mf_scheme,mf_fund
//   https://fintechprimitives.com/docs/api/cybrillapoa/#fund-scheme-v2
// 200 → FinPrim's object is stored as returned, replacing the earlier row for that ISIN. Only change: the two names are
//       plain columns (mf_scheme.name → mf_scheme_name, mf_fund.name → mf_fund_name). Nothing is added.
//       Stored only if the response is complete (properResponse): every field the docs list, with the right types.
// 404 or an incomplete 200 → not stored, and removed if it was there before.
// Anything else (timeout, 5xx) → retried; ISINs that still fail are listed in the result and their old row is kept.
// /funds lists what is stored. Full run (all ISINs, ~32 min): POST /api/admin/funds/sync (Admin API, run it locally).
// Scheduled (runFundsCheckPart): the same check for every scheme_master ISIN, once a day, in one go. A Vercel function stops
// at 300 s and a pass takes ~35 min, so the pass is split into parts of 250 s (~870 ISINs) that run one after the other:
// each part, when its time is up, calls the next itself, until the last ISIN is done (about 9 parts). New funds FinPrim
// returns are added, funds FinPrim no longer returns (404) are removed, and changes such as active true → false are stored
// (inactive funds aren't listed on /funds). GET /api/cron/funds-sync (Vercel cron, 12am IST) or Admin → Cron Jobs → Run now.
// Routine 200/404/429 calls are not written to poa_api_logs (7,635 per run); other failures are.
//
// Speed: 80% of FinPrim's own per-second limit, read from x-ratelimit-limit-second on every response. Our sandbox tenant
// gets 5 a second (300 a minute, 18,000 an hour), so 4 a second: a full run takes ~32 minutes. At a limit of 25 it would
// go 20 a second by itself. Near the end of a minute's allowance it waits, leaving 10% for the rest of the app.
// A 429 waits (retry-after) and asks again for the same ISIN; ISINs that still fail are tried again at the end.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const LEAVE_FOR_APP = 0.1
const SHARE_OF_LIMIT = 0.8
let perSecond = 5   // until the first response says otherwise
const gapMs = () => 1000 / Math.max(1, Math.floor(perSecond * SHARE_OF_LIMIT))

const OPTIONS = new Set(['growth', 'bonus', 'idcw', 'idcw_daily', 'idcw_weekly', 'idcw_monthly', 'idcw_fortnightly', 'idcw_quarterly',
  'idcw_half_yearly', 'idcw_annual', 'idcw_flexi'])
const THRESHOLD_TYPES = new Set(['lumpsum', 'withdrawal', 'instant_withdrawal', 'switch_in', 'switch_out', 'sip', 'swp', 'stp_in', 'stp_out'])
const isText = (v: unknown) => typeof v === 'string' && v.trim() !== ''

/** Is this 200 a complete Fund Scheme V2 object for this ISIN, per the docs' response table? Returns what's wrong, or null. */
export function properResponse(d: Record<string, unknown>, isin: string): string | null {
  if (d.object !== 'mf_scheme_plan') return 'object is not mf_scheme_plan'
  if (d.gateway !== 'cybrillapoa') return 'gateway is not cybrillapoa'
  if (String(d.isin ?? '').toUpperCase() !== isin) return 'different ISIN'
  if (!isText((d.mf_scheme as { name?: unknown } | null)?.name)) return 'no mf_scheme.name'
  if (!isText((d.mf_fund as { name?: unknown } | null)?.name)) return 'no mf_fund.name'
  if (d.type !== 'regular' && d.type !== 'direct') return 'type is not regular/direct'
  if (!OPTIONS.has(String(d.option))) return 'unknown option'
  if (d.option === 'growth' ? d.idcw_option !== null && d.idcw_option !== undefined : !['reinvestment', 'payout', null, undefined].includes(d.idcw_option as string)) return 'idcw_option does not fit option'
  if (typeof d.active !== 'boolean') return 'active is not true/false'
  if (!Array.isArray(d.thresholds) || !d.thresholds.length) return 'no thresholds'
  for (const t of d.thresholds as Record<string, unknown>[]) {
    if (!t || typeof t !== 'object' || !THRESHOLD_TYPES.has(String(t.type))) return 'threshold with unknown type'
    if (typeof t.amount_min !== 'number' && typeof t.units_min !== 'number') return `${t.type} threshold has no minimum`
    if (t.dates !== undefined && t.dates !== null && !(Array.isArray(t.dates) && t.dates.every((x) => Number.isInteger(x)))) return `${t.type} dates are not a list of days`
  }
  return null
}

/** FinPrim's Fund Scheme V2 object as stored: the same fields, with the two names as plain text columns. */
export function toStored(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(data)) {
    if (k === 'mf_scheme') out.mf_scheme_name = (v as { name?: string } | null)?.name ?? null
    else if (k === 'mf_fund') out.mf_fund_name = (v as { name?: string } | null)?.name ?? null
    else out[k] = v
  }
  return out
}

/** Waits when FinPrim says this second's or this minute's allowance is (nearly) used up. */
async function pace(rl: RateLimit) {
  if (rl.leftSecond !== null && rl.leftSecond <= 0) await sleep(1000)
  // Near the end of the minute's allowance: wait a bit; the next response says whether the window has refilled.
  if (rl.leftMinute !== null && rl.perMinute && rl.leftMinute <= Math.ceil(rl.perMinute * LEAVE_FOR_APP)) await sleep(5000)
}

/** Fund text from FinPrim is in capitals: "ICICI PRUDENTIAL FMCG FUND" → "ICICI Prudential FMCG Fund". */
const ACRONYMS = new Set(['ICICI', 'IDCW', 'FMCG', 'ETF', 'ETFS', 'FOF', 'ELSS', 'PSU', 'ESG', 'IT', 'US', 'UK', 'SBI', 'HDFC', 'UTI', 'DSP',
  'LIC', 'HSBC', 'PGIM', 'BNP', 'ITI', 'NJ', 'JM', 'AMC', 'MNC', 'CPSE', 'BSE', 'NSE', 'SDL', 'PSB', 'IBX', 'CRISIL', 'AAA', 'II', 'III',
  'IV', 'XI', 'XII', 'NASDAQ', 'S&P', 'TMF', 'SIF'])
export function titleText(s: string): string {
  const word = (w: string) => {
    const bare = w.replace(/[^A-Z0-9&]/gi, '').toUpperCase()
    if (ACRONYMS.has(bare)) return w.toUpperCase()
    return w.toLowerCase().replace(/(^|[(/])([a-z])/g, (_m, p, c) => p + c.toUpperCase())
  }
  // "REGULAR-IDCW" and "OMNI FOF-GROWTH": each part between hyphens is its own word.
  return s.replace(/\s+/g, ' ').trim().split(' ').map((w) => (w === 'G-SEC' ? 'G-Sec' : w.split('-').map(word).join('-'))).join(' ')
}

export type SyncResult = {
  scheme_master_rows: number; isins_checked: number; on_finprim: number; not_on_finprim: number
  incomplete: number; failed: string[]; old_rows_removed: number; added: number; removed: number; stored: number; took_ms: number
}

let running: Promise<SyncResult> | null = null

/** One run of the check. Two calls at once share the same run. */
export function syncFunds(): Promise<SyncResult> {
  running ??= run().finally(() => { running = null })
  return running
}

type Outcome = 'stored' | 'absent' | 'incomplete' | 'failed'

/** Asks FinPrim about one ISIN; stores it (complete 200) or removes it (404 / incomplete). Retries 429s and errors. */
type Checked = { outcome: Outcome; changed: 'added' | 'removed' | null; activeBefore?: boolean; activeNow?: boolean }

async function checkIsin(col: Collection, isin: string, deadline = Infinity): Promise<Checked> {
  const drop = async () => ((await col.deleteOne({ isin })).deletedCount ? 'removed' as const : null)
  for (let attempt = 0; attempt < 8 && Date.now() < deadline; attempt++) {
    const startedAt = Date.now()
    let r
    try {
      r = await fpRaw('GET', `/v2/mf_scheme_plans/cybrillapoa/${isin}?expand=mf_scheme,mf_fund`, { logOnly: (st) => ![200, 404, 429].includes(st) })
    } catch {
      await sleep(2000 * (attempt + 1)); continue
    }
    if (r.rateLimit.perSecond) perSecond = r.rateLimit.perSecond
    await pace(r.rateLimit)
    await sleep(Math.max(0, gapMs() - (Date.now() - startedAt)))
    if (r.status === 429) { await sleep(1000 * (r.rateLimit.retryAfter ?? 1) + 500 * attempt); continue }
    const data = r.data as Record<string, unknown> | null
    if (r.status === 200 && data && typeof data === 'object') {
      const wrong = properResponse(data, isin)
      if (wrong) {
        console.log(`[fund-sync] ${isin}: not stored, ${wrong}`)
        return { outcome: 'incomplete', changed: await drop() }
      }
      const before = await col.findOneAndReplace({ isin }, toStored(data), { upsert: true, returnDocument: 'before', projection: { _id: 0, active: 1 } })
      return { outcome: 'stored', changed: before ? null : 'added', activeBefore: before?.active as boolean | undefined, activeNow: data.active as boolean }
    }
    if (r.status === 404) return { outcome: 'absent', changed: await drop() }
    await sleep(2000 * (attempt + 1))   // 5xx or an unexpected body: ask again
  }
  return { outcome: 'failed', changed: null }
}

async function run(): Promise<SyncResult> {
  const started = Date.now()
  const sm = (await fundsDb()).collection('scheme_master')
  const rows = await sm.countDocuments({})
  const isins = [...new Set(((await sm.distinct('isin', { isin: { $nin: [null, ''] } })) as string[])
    .map((i) => i.trim().toUpperCase()).filter((i) => /^IN[A-Z0-9]{10}$/.test(i)))].sort()

  const col = (await referencesDb()).collection('fp_funds')
  // Only FinPrim's Fund Scheme V2 objects in the stored shape belong here: anything else (earlier versions) goes first.
  const oldRows = (await col.deleteMany({ $or: [{ object: { $ne: 'mf_scheme_plan' } }, { mf_scheme: { $exists: true } }, { mf_fund: { $exists: true } }] })).deletedCount
  let added = 0, removed = 0

  const check = async (isin: string): Promise<Outcome> => {
    const r = await checkIsin(col, isin)
    if (r.changed === 'added') added++
    if (r.changed === 'removed') removed++
    return r.outcome
  }

  const outcome = new Map<string, Outcome>()
  const progress = () => {
    const v = [...outcome.values()]
    console.log(`[fund-sync] ${v.length}/${isins.length} checked · ${v.filter((o) => o === 'stored').length} on FinPrim · `
      + `${v.filter((o) => o === 'absent').length} 404 · ${v.filter((o) => o === 'incomplete').length} incomplete · `
      + `${v.filter((o) => o === 'failed').length} failed · ${perSecond}/s limit`)
  }
  for (const isin of isins) {
    outcome.set(isin, await check(isin))
    if (outcome.size % 500 === 0) progress()
  }
  progress()
  // Second and third chances for ISINs that kept failing (FinPrim down for a moment), so none is skipped.
  for (let pass = 0; pass < 2; pass++) {
    const again = [...outcome].filter(([, o]) => o === 'failed').map(([i]) => i)
    if (!again.length) break
    await sleep(30_000)
    for (const isin of again) outcome.set(isin, await check(isin))
  }

  // ISINs no longer in scheme_master at all.
  removed += (await col.deleteMany({ isin: { $nin: isins } })).deletedCount
  const count = (o: Outcome) => [...outcome.values()].filter((x) => x === o).length

  return {
    scheme_master_rows: rows, isins_checked: isins.length, on_finprim: count('stored'), not_on_finprim: count('absent'), incomplete: count('incomplete'),
    failed: [...outcome].filter(([, o]) => o === 'failed').map(([i]) => i), old_rows_removed: oldRows, added, removed,
    stored: await col.countDocuments(), took_ms: Date.now() - started,
  }
}

export type BatchResult = {
  isins_total: number; started_from: string | null; checked: number
  /** Newly stored: FinPrim returned these completely and they weren't in fp_funds. */
  added: string[]
  /** Were in fp_funds; FinPrim now answers 404 or incompletely, so they were taken out. */
  removed: string[]
  became_inactive: string[]; became_active: string[]
  not_on_finprim: number; incomplete: string[]; failed: string[]
  /** fp_funds rows whose ISIN is no longer in scheme_master at all, taken out. */
  left_scheme_master: string[]
  /** Where this pass through all ISINs stands after the run, and whether the run finished a pass. */
  pass_done: number; pass_completed: boolean; next_from: string | null
  stored: number; took_ms: number
  /** Which pass (chain) and which part of it this run was; whether it started the next part. */
  chain?: string; part?: number; next_part_started?: boolean; stopped?: string | null
  /** Parts run in a row since this start (1–PARTS_PER_START); why the chain paused for the next resume; what the next part answered. */
  hop?: number; waiting?: string | null; next_part_error?: string | null
}

/** How a run started: Vercel's cron, or "Run now" on Admin → Cron Jobs. */
export type CronTrigger = 'schedule' | 'manual'

/** Writes one run's row to poa_app.poa_api_logs (the Cron Jobs page reads these). A logging failure never fails the run. */
async function logCronRun(path: string, request: Record<string, unknown>, status: number, ms: number, response: unknown, error: string | null) {
  try {
    await (await appDb()).collection('poa_api_logs').insertOne({
      service: 'cron', user_id: null, method: 'CRON', path, http_status: status, duration_ms: ms, request, response, error, created_at: new Date(),
    })
  } catch (e) {
    console.error('[fund-sync] could not write the run log', e)
  }
}

/** Thrown when another run of the check holds the lock; the caller answers 409 and nothing is logged. */
export class SyncBusy extends Error {}

const STATE_ID = 'funds-sync'
const LOCK_MS = 330_000   // longer than a function may run (300 s), so a run that died frees the lock by itself

type State = { _id: string; chain?: string | null; part?: number; next_from?: string | null; pass_done?: number; locked_until?: Date | null; updated_at?: Date }
const MAX_PARTS = 20   // a pass needs ~9; this only stops a chain that would never end

/**
 * How many parts one start (the cron, a resume, Run now) runs in a row. Vercel answers 508 INFINITE_LOOP_DETECTED when a
 * function's calls to itself go 5 deep: on 21 and 22 Dec 2026 part 5 → part 6 was refused both nights and the pass stopped.
 * So after 5 parts the chain pauses, and the next resume (a fresh call from Vercel's cron) carries on from where it stopped.
 */
export const PARTS_PER_START = 5
/** vercel.json crons for /api/cron/funds-sync (UTC; on Hobby each fires somewhere within its hour). The start begins a new
 *  pass at 12:00 am IST; each resume (1:30, 2:30, 3:30 am IST) carries on an unfinished pass and does nothing otherwise. */
export const START_SCHEDULE = '30 18 * * *'
export const RESUME_SCHEDULES = ['0 20 * * *', '0 21 * * *', '0 22 * * *']

/**
 * One part of the daily check. Part 1 starts a new pass (chain) at the first ISIN; each later part goes on from where the
 * last stopped (poa_app.cron_state, _id "funds-sync": chain, next_from, pass_done). A part checks for `budgetMs`, saves
 * where it stopped, writes its summary row to poa_app.poa_api_logs (path cron:/api/cron/funds-sync), and if ISINs are left
 * calls GET {origin}/api/cron/funds-sync?chain=…&part=N+1 to start the next part straight away. A part from an older chain
 * (Run now started a new pass meanwhile) stops. A lock in the same row keeps two parts from running at once.
 */
export async function runFundsCheckPart({ origin, chain, part = 1, hop = 1, trigger = 'schedule' as CronTrigger, budgetMs = 250_000,
  path = 'cron:/api/cron/funds-sync' }: { origin: string; chain?: string; part?: number; hop?: number; trigger?: CronTrigger; budgetMs?: number; path?: string }): Promise<BatchResult> {
  const started = Date.now()
  const state = (await appDb()).collection<State>('cron_state')
  try {
    await state.updateOne({ _id: STATE_ID, $or: [{ locked_until: null }, { locked_until: { $lt: new Date() } }] },
      { $set: { locked_until: new Date(started + LOCK_MS) } }, { upsert: true })
  } catch (e) {
    // The row exists and is locked, so the upsert tried a second row with the same _id.
    if ((e as { code?: number }).code === 11000) throw new SyncBusy('The fund check is already running. It carries on by itself until every fund is checked.')
    throw e
  }
  const fresh = !chain
  const chainId = fresh ? `${new Date(started).toISOString()}` : chain!
  const request = { job: 'funds-sync', trigger, chain: chainId, part, hop }
  try {
    const at = await state.findOne({ _id: STATE_ID })
    if (!fresh && (at?.chain !== chainId || !at?.next_from)) {
      // Superseded by a newer pass, or this pass already finished: nothing to do, nothing logged.
      await state.updateOne({ _id: STATE_ID }, { $set: { locked_until: null } })
      throw new SyncBusy('This pass was replaced by a newer one or is already finished.')
    }
    const result: BatchResult = { ...await batch(fresh ? null : at!.next_from!, fresh ? 0 : at?.pass_done ?? 0, budgetMs, started), chain: chainId, part, hop }
    await state.updateOne({ _id: STATE_ID }, { $set: { chain: chainId, part, next_from: result.next_from, pass_done: result.pass_done, locked_until: null, updated_at: new Date() } })
    result.stopped = null; result.waiting = null; result.next_part_error = null; result.next_part_started = false
    if (!result.pass_completed) {
      if (part >= MAX_PARTS) result.stopped = `stopped after ${MAX_PARTS} parts`
      else if (hop >= PARTS_PER_START) result.waiting = `paused after ${PARTS_PER_START} parts in a row (Vercel refuses a 6th self-call); the next resume carries on`
      else {
        result.next_part_error = await startNextPart(origin, chainId, part + 1, hop + 1, trigger)
        result.next_part_started = !result.next_part_error
        if (result.next_part_error) result.stopped = `could not start the next part (${result.next_part_error}); the next resume carries on`
      }
    }
    await logCronRun(path, request, 200, result.took_ms, result, null)
    return result
  } catch (e) {
    if (e instanceof SyncBusy) throw e
    // A part that broke (database or Treasury unreachable…) is recorded too, so the Cron Jobs page shows it as failed.
    await state.updateOne({ _id: STATE_ID }, { $set: { locked_until: null } }).catch(() => {})
    await logCronRun(path, request, 500, Date.now() - started, null, (e as Error).message)
    throw e
  }
}

/** Where the next part is called: the production domain on Vercel (a deployment's own *.vercel.app URL can sit behind
 *  Vercel's login), otherwise the address this request came to (localhost when running locally). */
export function selfOrigin(req: Request): string {
  if (process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  return new URL(req.url).origin
}

/**
 * Calls the cron route for the next part and doesn't wait for it to finish (that takes 250 s): the request is sent and,
 * after 10 s, our side lets go. Vercel keeps a function running when its caller disconnects (request cancellation is
 * off unless a project turns it on), so the next part runs on in its own 300 s. Null if it started; otherwise why not
 * (saved in the part's log row, so the Cron Jobs page shows it).
 */
async function startNextPart(origin: string, chain: string, part: number, hop: number, trigger: CronTrigger): Promise<string | null> {
  const secret = process.env.CRON_SECRET
  if (!secret) return 'CRON_SECRET is not set'
  const url = `${origin}/api/cron/funds-sync?chain=${encodeURIComponent(chain)}&part=${part}&hop=${hop}&trigger=${trigger}`
  try {
    const r = await fetch(url, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(10_000) })
    // An answer within 10 s means the part was refused at once (401, 409, Vercel's 508…) rather than started.
    const vercelError = r.headers.get('x-vercel-error')
    return `answered ${r.status}${vercelError ? ` ${vercelError}` : ''}`
  } catch (e) {
    // Timed out: the next part is running. Any other failure (DNS, connection refused) means it never started.
    return (e as Error).name === 'TimeoutError' ? null : (e as Error).message || 'request failed'
  }
}

/**
 * Carries on the last pass if it isn't finished (paused after PARTS_PER_START parts, or a hand-off failed): the resume
 * crons call this, and so does Run now. Null when there is nothing to carry on. Busy (SyncBusy) if a part is running.
 */
export async function resumeFundsCheck({ origin, trigger = 'schedule' as CronTrigger, path = 'cron:/api/cron/funds-sync' }:
  { origin: string; trigger?: CronTrigger; path?: string }): Promise<BatchResult | null> {
  const at = await (await appDb()).collection<State>('cron_state').findOne({ _id: STATE_ID })
  if (!at?.chain || !at.next_from) return null
  // Passes started before the part was kept in cron_state (22 Dec 2026): take it from the last part's log row.
  const last = at.part ? null : await (await appDb()).collection('poa_api_logs')
    .findOne({ 'response.chain': at.chain, 'response.part': { $type: 'number' } }, { sort: { created_at: -1 } })
  const part = at.part ?? ((last?.response as { part?: number } | undefined)?.part ?? 1)
  return runFundsCheckPart({ origin, chain: at.chain, part: part + 1, hop: 1, trigger, path })
}

async function batch(nextFrom: string | null, passDone: number, budgetMs: number, started: number): Promise<BatchResult> {
  const sm = (await fundsDb()).collection('scheme_master')
  const isins = [...new Set(((await sm.distinct('isin', { isin: { $nin: [null, ''] } })) as string[])
    .map((i) => i.trim().toUpperCase()).filter((i) => /^IN[A-Z0-9]{10}$/.test(i)))].sort()
  if (!isins.length) throw new Error('scheme_master returned no ISINs')
  const col = (await referencesDb()).collection('fp_funds')

  // Funds whose ISIN surplo took out of scheme_master. Skipped if scheme_master suddenly lists far fewer ISINs than
  // fp_funds holds (a half-loaded scheme_master), so a bad read never empties the fund list.
  const storedCount = await col.countDocuments()
  let leftSchemeMaster: string[] = []
  if (isins.length >= storedCount / 2) {
    leftSchemeMaster = (await col.distinct('isin', { isin: { $nin: isins } })) as string[]
    if (leftSchemeMaster.length) await col.deleteMany({ isin: { $in: leftSchemeMaster } })
  }

  // Start at the first ISIN after where the last part stopped (ISINs are read again each part, in order, so a fund surplo
  // adds during the pass is reached if it sorts after that point, and otherwise the next day).
  let i = nextFrom ? isins.findIndex((x) => x >= nextFrom) : 0
  if (i < 0) i = isins.length
  if (!nextFrom) passDone = 0
  const startedFrom = isins[i] ?? null
  const out = { added: [] as string[], removed: [] as string[], became_inactive: [] as string[], became_active: [] as string[],
    incomplete: [] as string[], failed: [] as string[] }
  let checked = 0, notOnFinprim = 0, passCompleted = false
  while (i < isins.length && Date.now() - started < budgetMs) {
    const isin = isins[i]
    // Retries of a slow ISIN stop 30 s after the budget, inside Vercel's 300 s; it counts as failed and comes round again.
    const r = await checkIsin(col, isin, started + budgetMs + 30_000)
    checked++; passDone++
    if (r.changed === 'added') out.added.push(isin)
    if (r.changed === 'removed') out.removed.push(isin)
    if (r.outcome === 'absent') notOnFinprim++
    if (r.outcome === 'incomplete') out.incomplete.push(isin)
    if (r.outcome === 'failed') out.failed.push(isin)
    if (r.activeBefore === true && r.activeNow === false) out.became_inactive.push(isin)
    if (r.activeBefore === false && r.activeNow === true) out.became_active.push(isin)
    i++
  }
  passCompleted = i >= isins.length
  const result: BatchResult = {
    isins_total: isins.length, started_from: startedFrom, checked, ...out, not_on_finprim: notOnFinprim, left_scheme_master: leftSchemeMaster,
    pass_done: passDone, pass_completed: passCompleted, next_from: passCompleted ? null : isins[i], stored: await col.countDocuments(), took_ms: Date.now() - started,
  }
  console.log('[fund-sync] batch', JSON.stringify({ ...result, added: result.added.length, removed: result.removed.length }))
  return result
}
