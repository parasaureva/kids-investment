import { ObjectId, type Collection } from 'mongodb'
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
// /funds lists what is stored. Full run (all ISINs, ~32 min): POST /api/admin/funds/sync (console, run it locally).
// Nightly (syncNewFunds): only ISINs surplo added to scheme_master in the last 7 days that aren't stored yet —
// GET /api/cron/funds-sync (Vercel cron, 12am IST) or POST /api/admin/funds/sync?new=1.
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
async function checkIsin(col: Collection, isin: string): Promise<{ outcome: Outcome; changed: 'added' | 'removed' | null }> {
  const drop = async () => ((await col.deleteOne({ isin })).deletedCount ? 'removed' as const : null)
  for (let attempt = 0; attempt < 8; attempt++) {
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
      const res = await col.replaceOne({ isin }, toStored(data), { upsert: true })
      return { outcome: 'stored', changed: res.upsertedCount ? 'added' : null }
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

export type NewFundsResult = {
  window_days: number; new_isins: number; checked: number; added: string[]; not_on_finprim: string[]; incomplete: string[]
  failed: string[]; carried_over: number; stored: number; took_ms: number
}

/**
 * The nightly check: ISINs surplo first added to scheme_master in the last `days` days (a row's _id is its insert time;
 * surplo's upserts keep it) that aren't in fp_funds yet. Each is checked like the full run; nothing else is touched.
 * The 7-day window catches up after a night the cron didn't run; the few 404 ISINs in it are just asked again.
 * Stops after `budgetMs` (a Vercel function may run 300 s); what's left is still "new" the next night. One summary row
 * goes to poa_app.poa_api_logs (path cron:/api/cron/funds-sync), since Vercel keeps function logs only briefly.
 */
export async function syncNewFunds({ days = 7, budgetMs = 250_000, path = 'cron:/api/cron/funds-sync' } = {}): Promise<NewFundsResult> {
  const started = Date.now()
  const since = ObjectId.createFromTime(Math.floor(started / 1000) - days * 86_400)
  const sm = (await fundsDb()).collection('scheme_master')
  const recent = [...new Set(((await sm.distinct('isin', { _id: { $gt: since }, isin: { $nin: [null, ''] } })) as string[])
    .map((i) => i.trim().toUpperCase()).filter((i) => /^IN[A-Z0-9]{10}$/.test(i)))].sort()
  const col = (await referencesDb()).collection('fp_funds')
  const have = new Set((await col.find({ isin: { $in: recent } }, { projection: { _id: 0, isin: 1 } }).toArray()).map((r) => r.isin as string))
  const todo = recent.filter((i) => !have.has(i))

  const out = { added: [] as string[], not_on_finprim: [] as string[], incomplete: [] as string[], failed: [] as string[] }
  let checked = 0
  for (const isin of todo) {
    if (Date.now() - started > budgetMs) break
    const { outcome } = await checkIsin(col, isin)
    checked++
    if (outcome === 'stored') out.added.push(isin)
    else if (outcome === 'absent') out.not_on_finprim.push(isin)
    else out[outcome].push(isin)
  }
  const result: NewFundsResult = {
    window_days: days, new_isins: todo.length, checked, ...out, carried_over: todo.length - checked,
    stored: await col.countDocuments(), took_ms: Date.now() - started,
  }
  console.log('[fund-sync] new funds', JSON.stringify(result))
  try {
    await (await appDb()).collection('poa_api_logs').insertOne({
      service: 'cron', user_id: null, method: 'CRON', path, http_status: 200, duration_ms: result.took_ms,
      request: { window_days: days }, response: result, error: null, created_at: new Date(),
    })
  } catch (e) {
    console.error('[fund-sync] could not write the summary log', e)
  }
  return result
}
