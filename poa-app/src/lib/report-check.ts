import { fpRaw } from './finprim'
import { userDataDb } from './db'
import { resourceByKey } from './fp/catalog'
import { runKycReport } from './fp/kyc-report'

// Admin → Reports → Overview: every report endpoint the app has, called once to see whether it answers.
// A check saves nothing (no report rows); the FinPrim calls are logged in poa_app.poa_api_logs as usual.
// The report pages (src/components/admin/ReportConsole.tsx) run the same calls and save their rows in poa_reports.

type Endpoint = {
  key: string; label: string; method: string; path: string; source: 'FinPrim' | 'App'
  /** The report page for it (a catalog resource key), or null when it has none yet. */
  page: string | null; stored: string | null
  /** The check fills mf_investment_account with the newest investment account (these reports need one). */
  needsAccount?: boolean; note?: string
}

const fromCatalog = (key: string, note?: string): Endpoint => {
  const r = resourceByKey(key)!
  const op = r.ops.find((o) => o.kind === 'report')!
  const app = r.report?.source === 'app'
  return { key, label: r.label, method: app ? '—' : op.method, path: app ? 'built from poa_app (users, KYC forms, bank checks)' : op.path,
    source: app ? 'App' : 'FinPrim', page: key, stored: `poa_reports.${r.collection}`, note }
}

export const REPORT_ENDPOINTS: Endpoint[] = [
  fromCatalog('type-summary', 'Only transactions the RTA has processed.'),
  fromCatalog('aum-summary', 'Only transactions the RTA has processed.'),
  fromCatalog('transaction-list', 'Only transactions the RTA has processed.'),
  fromCatalog('purchase-list'),
  fromCatalog('redemption-list'),
  fromCatalog('kyc-report'),
  { key: 'capital-gains', label: 'Capital gains', method: 'POST', path: '/v2/transactions/reports/capital_gains', source: 'FinPrim', page: null, stored: null, needsAccount: true, note: 'Per investment account. No page yet.' },
  { key: 'scheme-returns', label: 'Scheme-wise returns', method: 'POST', path: '/v2/transactions/reports/scheme_wise_returns', source: 'FinPrim', page: null, stored: null, needsAccount: true, note: 'Per investment account. No page yet.' },
  { key: 'account-returns', label: 'Account-wise returns', method: 'POST', path: '/v2/transactions/reports/investment_account_wise_returns', source: 'FinPrim', page: null, stored: null, needsAccount: true, note: 'Per investment account. No page yet.' },
  { key: 'investor-list', label: 'Investor list', method: 'POST', path: '/v2/investors/reports/investor_list', source: 'FinPrim', page: null, stored: null, note: 'Needs a partner (ARN/RIA), which we don\u2019t use.' },
]

export type CheckResult = {
  key: string; works: boolean; status: number | null; ms: number; rows: number | null; message: string | null; filters: Record<string, unknown>
}

const rowsIn = (d: unknown): number | null => {
  const o = d as { data?: { rows?: unknown[] }; rows?: unknown[] } | null
  const rows = o?.data?.rows ?? o?.rows
  return Array.isArray(rows) ? rows.length : null
}

/** Calls every report endpoint once, one after another (FinPrim allows 5 calls a second). */
export async function checkReports(): Promise<{ tested_at: string; account: string | null; results: CheckResult[] }> {
  const account = (await (await userDataDb()).collection('investment_accounts').findOne({ fp_id: { $exists: true } }, { sort: { created_at: -1 } }))?.fp_id as string | undefined
  const results: CheckResult[] = []
  for (const e of REPORT_ENDPOINTS) {
    const started = Date.now()
    const filters: Record<string, unknown> = e.needsAccount && account ? { mf_investment_account: account } : {}
    try {
      if (e.source === 'App') {
        const data = await runKycReport({})
        results.push({ key: e.key, works: true, status: 200, ms: Date.now() - started, rows: rowsIn(data), message: null, filters })
        continue
      }
      const r = await fpRaw(e.method, e.path, { json: filters })
      const err = r.data as { error?: { message?: string; errors?: { field?: string; message?: string }[] }; errors?: { message?: string }[] } | null
      const detail = err?.error?.errors?.map((x) => [x.field, x.message].filter(Boolean).join(' ')).join('; ')
      const message = r.status >= 200 && r.status < 300 ? null
        : [err?.error?.message ?? err?.errors?.[0]?.message ?? `HTTP ${r.status}`, detail].filter(Boolean).join(': ')
      results.push({ key: e.key, works: r.status >= 200 && r.status < 300, status: r.status, ms: r.ms, rows: rowsIn(r.data), message, filters })
    } catch (err) {
      results.push({ key: e.key, works: false, status: null, ms: Date.now() - started, rows: null, message: (err as Error).message, filters })
    }
  }
  return { tested_at: new Date().toISOString(), account: account ?? null, results }
}
