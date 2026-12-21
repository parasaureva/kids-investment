'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, errorText } from '@/lib/client'
import { Note, Spinner } from '@/components/ui'
import { AdminHead, Icon, StatusPill, type IconName } from '@/components/admin/AdminShell'
import ReportConsole from '@/components/admin/ReportConsole'
import { ConsoleContext, type Ctx } from '@/components/admin/ConsoleShell'

type Endpoint = {
  key: string; label: string; method: string; path: string; source: 'FinPrim' | 'App'; page: string | null; stored: string | null
  needsAccount?: boolean; note?: string
}
type Result = { key: string; works: boolean; status: number | null; ms: number; rows: number | null; message: string | null; filters: Record<string, unknown> }
type Check = { endpoints: Endpoint[]; tested_at?: string; account?: string | null; results?: Result[] }

// The report pages are the FinPrim console's (src/components/admin/ReportConsole.tsx), shown here without the console
// frame: no "acting for" user, so runs aren't tied to an investor.
const NO_CONSOLE: Ctx = { users: [], user: null, setUserId: () => {}, clientIp: '', sandbox: true, tenant: null }

const ICON: Record<string, IconName> = {
  'type-summary': 'bars', 'aum-summary': 'pie', 'transaction-list': 'list', 'purchase-list': 'down', 'redemption-list': 'up', 'kyc-report': 'shield',
}
const DESCRIPTION: Record<string, string> = {
  'type-summary': 'Total amount per transaction type (purchase, redemption, switch…) for transactions the RTA has processed in the date range.',
  'aum-summary': 'Assets under management per fund category: equity, debt, liquid and others.',
  'transaction-list': 'Every transaction the RTA has processed, newest first.',
  'purchase-list': 'Purchase orders and SIP instalments in any state, with amounts, units and folio.',
  'redemption-list': 'Redemption orders and SWP instalments in any state.',
  'kyc-report': 'Each user’s KYC progress on POA: checks, KYC form, DigiLocker, e-sign and bank verification.',
}
const STAMP = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })

// Admin → Reports: a button per report across the top, Overview first.
export default function Reports({ current }: { current: string }) {
  const [check, setCheck] = useState<Check | null>(null)
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState('')

  async function test() {
    setTesting(true); setError('')
    try { setCheck(await api<Check>('/api/admin/reports/check', { json: {} })) } catch (e) { setError(errorText(e)) } finally { setTesting(false) }
  }
  useEffect(() => {
    api<Check>('/api/admin/reports/check').then((d) => setCheck((c) => c ?? d), (e) => setError(errorText(e)))
  }, [])

  const pages = (check?.endpoints ?? []).filter((e) => e.page)
  const open = pages.find((e) => e.page === current)
  const result = (key: string) => check?.results?.find((r) => r.key === key)
  const working = check?.results?.filter((r) => r.works).length

  return (
    <>
      <nav className="adm-pills" aria-label="Reports">
        <Link href="/admin/reports" className={`adm-pill${!current ? ' on' : ''}`}><Icon name="grid" />Overview</Link>
        {pages.map((e) => (
          <Link key={e.key} href={`/admin/reports?r=${e.page}`} className={`adm-pill${current === e.page ? ' on' : ''}`}>
            <Icon name={ICON[e.key] ?? 'file'} />{e.label}
          </Link>
        ))}
      </nav>

      {error && <Note kind="error">{error}</Note>}

      {current ? (
        <>
          <AdminHead title={open?.label ?? 'Report'}
            actions={open && <span className="adm-chip">{open.source === 'App' ? 'Built from app data' : 'FinPrim'}</span>}>
            {DESCRIPTION[current] ?? ''}
          </AdminHead>
          <div className="adm-report">
            <ConsoleContext.Provider value={NO_CONSOLE}>
              <ReportConsole key={current} resourceKey={current} />
            </ConsoleContext.Provider>
          </div>
        </>
      ) : (
        <>
          <AdminHead title="Report endpoints"
            actions={<button className="adm-btn primary" onClick={test} disabled={testing || !check}>
              {testing ? <><Spinner /> Testing…</> : <><Icon name="play" size={13} />{check?.results ? 'Test again' : 'Test all endpoints'}</>}
            </button>}>
            Every report the app can pull. Testing calls each endpoint once and saves nothing; open a report to run it with filters and save its rows.
          </AdminHead>

          {!check ? (!error && <div className="center" style={{ padding: 48 }}><Spinner /></div>) : (
            <section className="adm-card">
              <div className="adm-card-head">
                <h2>{check.endpoints.length} endpoints</h2>
                <span className="spacer" />
                {check.results
                  ? <span className="adm-muted adm-small">{working} of {check.results.length} working · tested {STAMP.format(new Date(check.tested_at!))}</span>
                  : <span className="adm-muted adm-small">Not tested yet</span>}
              </div>
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead><tr><th>Report</th><th>Endpoint</th><th>Status</th><th className="num">Rows</th><th className="num">Time</th><th /></tr></thead>
                  <tbody>
                    {check.endpoints.map((e) => {
                      const r = result(e.key)
                      return (
                        <tr key={e.key}>
                          <td className="wrap">
                            <div className="adm-job"><strong>{e.label}</strong>{e.note && <span className="adm-muted adm-small">{e.note}</span>}</div>
                          </td>
                          <td>
                            <div className="adm-job">
                              {e.source === 'App' ? <span>Built from poa_app</span>
                                : <code className="adm-code adm-path" title={e.path}><span className="adm-method">{e.method}</span>{e.path.replace(/^\/v2\//, '/')}</code>}
                              <span className="adm-muted adm-small">{e.stored ? `Saved in ${e.stored.replace('poa_reports.', '')}` : 'Not saved'}</span>
                            </div>
                          </td>
                          <td>
                            {!r ? <StatusPill tone="idle">Not tested</StatusPill>
                              : r.works ? <StatusPill tone="ok">Working</StatusPill>
                              : <span className="adm-job" title={r.message ?? ''}>
                                  <StatusPill tone="bad">{r.status === 404 ? 'Not available' : `Error ${r.status ?? ''}`.trim()}</StatusPill>
                                  <span className="adm-muted adm-small" style={{ whiteSpace: 'normal', maxWidth: 240 }}>{r.message}</span>
                                </span>}
                          </td>
                          <td className="num">{r?.rows ?? '—'}</td>
                          <td className="num">{r ? `${r.ms} ms` : '—'}</td>
                          <td className="num">{e.page && <Link className="adm-btn" href={`/admin/reports?r=${e.page}`}>Open<Icon name="chevron" size={13} /></Link>}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="adm-card-foot">
                {check.account && <>Account reports were tested with {check.account}, the newest investment account. </>}
                0 rows on the transaction reports is expected until the RTA processes an order. Saved rows go to the poa_reports database.
              </div>
            </section>
          )}
        </>
      )}
    </>
  )
}
