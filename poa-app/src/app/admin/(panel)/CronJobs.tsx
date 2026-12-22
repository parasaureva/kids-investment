'use client'

import { Fragment, useEffect, useState } from 'react'
import { api, errorText } from '@/lib/client'
import { Note, Spinner } from '@/components/ui'
import { AdminHead, Icon, StatusPill } from '@/components/admin/AdminShell'

type Run = {
  at: string; trigger: 'schedule' | 'manual'; status: 'success' | 'partial' | 'failed'; took_ms: number | null
  kind: 'all' | 'new'; checked: number | null; added: string[]; removed: string[]; became_inactive: string[]; became_active: string[]
  not_on_finprim: number; incomplete: string[]; failed: string[]; left_scheme_master: string[]
  pass_done: number | null; isins_total: number | null; pass_completed: boolean; stored: number | null; error: string | null
  part: number | null; stopped: string | null; waiting: string | null; chain: string | null; hop: number | null
}
type PassState = 'complete' | 'running' | 'paused' | 'unfinished' | 'failed'
type Pass = {
  id: string; kind: 'all' | 'new'; trigger: Run['trigger']; started_at: string; last_at: string; state: PassState; note: string | null
  parts: Run[]; took_ms: number; checked: number; pass_done: number | null; isins_total: number | null; stored: number | null
  added: string[]; removed: string[]; left_scheme_master: string[]; became_inactive: string[]; became_active: string[]
  not_on_finprim: number; failed: string[]; incomplete: string[]
}
type Job = {
  id: string; name: string; description: string; schedules: string[]; schedule_text: string; route: string; reads: string; writes: string
  next_run: string; last_slot: string; missed: boolean; passes: Pass[]; last_complete: string | null
}

const DATE = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })
const TIME = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true })
const when = (iso: string) => `${DATE.format(new Date(iso))}, ${TIME.format(new Date(iso))}`
const time = (iso: string) => TIME.format(new Date(iso))
function ago(iso: string, now: number) {
  const mins = Math.round((now - new Date(iso).getTime()) / 60_000)
  const fmt = (m: number) => (m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`)
  return mins >= 0 ? `${fmt(Math.max(mins, 1))} ago` : `in ${fmt(-mins)}`
}
const n = (v: number) => v.toLocaleString('en-IN')
const took = (ms: number | null) => (ms === null ? '—' : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 60_000).toFixed(1)} min`)

function PassStatus({ pass }: { pass: Pass | undefined }) {
  if (!pass) return <StatusPill tone="idle">Not run yet</StatusPill>
  switch (pass.state) {
    case 'complete': return <StatusPill tone="ok">Complete</StatusPill>
    case 'running': return <StatusPill tone="idle">Running</StatusPill>
    case 'paused': return <StatusPill tone="idle">Paused</StatusPill>
    case 'unfinished': return <StatusPill tone="warn">Unfinished</StatusPill>
    default: return <StatusPill tone="bad">Failed</StatusPill>
  }
}

/** How far the pass got: a bar and "4,934 / 7,634". */
function Progress({ pass }: { pass: Pass }) {
  if (pass.kind === 'new') return <span className="adm-muted adm-small">new funds only</span>
  if (!pass.isins_total) return <span className="adm-muted">—</span>
  const done = pass.pass_done ?? 0
  return (
    <span className="adm-progress" title={`${n(done)} of ${n(pass.isins_total)} ISINs checked`}>
      <span className={`adm-progress-bar ${pass.state}`}><span style={{ width: `${Math.min(100, (done / pass.isins_total) * 100)}%` }} /></span>
      <span className="adm-small">{n(done)} / {n(pass.isins_total)}</span>
    </span>
  )
}

/** What one part did, in a few words. */
function partResult(r: Run) {
  if (r.error) return { text: `Error: ${r.error}`, tone: 'bad' }
  if (r.pass_completed) return { text: 'Last part: pass complete', tone: 'ok' }
  if (r.stopped) return { text: `Stopped: ${r.stopped}`, tone: 'bad' }
  if (r.waiting) return { text: 'Paused: waits for the next resume', tone: 'dim' }
  return { text: 'Started the next part', tone: 'dim' }
}

/** A date with how long ago (or until) under it. */
function When({ iso, now }: { iso: string | null | undefined; now: number }) {
  if (!iso) return <span className="adm-muted">—</span>
  return <span className="adm-when"><span>{when(iso)}</span><span>{ago(iso, now)}</span></span>
}

function List({ label, items }: { label: string; items: string[] }) {
  return items.length ? <div><span className="adm-muted">{label} ({items.length}):</span> {items.join(', ')}</div> : null
}

// Admin → Cron Jobs: what runs on a schedule, when it last ran, what each night's pass did, and a "Run now" button.
// Data: GET /api/admin/cron (part rows in poa_app.poa_api_logs, grouped into passes). Run now: POST /api/admin/cron/[job]/run.
export default function CronJobs() {
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState<string | null>(null)
  const [done, setDone] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  // The time is read when data arrives (not while the page is pre-rendered), so "in 8 h" / "4 h ago" are current.
  const [now, setNow] = useState(0)

  const fetchJobs = () => api<{ jobs: Job[] }>('/api/admin/cron').then((d) => { setJobs(d.jobs); setNow(Date.now()) }, (e) => setError(errorText(e)))
  useEffect(() => { fetchJobs() }, [])
  async function load() {
    setLoading(true); setError('')
    await fetchJobs()
    setLoading(false)
  }

  async function runNow(job: Job) {
    setRunning(job.id); setError(''); setDone('')
    try {
      const { result } = await api<{ result: { part?: number; checked: number; added: string[]; removed: string[]; pass_done: number; isins_total: number; took_ms: number } }>(`/api/admin/cron/${job.id}/run`, { json: {} })
      setDone(`${job.name}: part ${result.part ?? 1} checked ${n(result.checked)} ISIN${result.checked === 1 ? '' : 's'} in ${took(result.took_ms)} (added ${result.added.length}, removed ${result.removed.length}). `
        + `The next parts run on their own, one after another; Refresh to follow them.`)
      await load()
    } catch (e) {
      setError(errorText(e)); await load()
    } finally { setRunning(null) }
  }

  const next = jobs?.map((j) => j.next_run).sort()[0]

  return (
    <>
      <AdminHead title="Cron jobs"
        actions={<>
          {next && <span className="adm-chip"><Icon name="clock" size={14} />Next run {when(next)} · {ago(next, now)}</span>}
          <button className="adm-btn" onClick={load} disabled={loading}><Icon name="refresh" size={14} />{loading ? 'Refreshing…' : 'Refresh'}</button>
        </>}>
        Jobs Vercel runs on a schedule, when each last ran and what it did. Times are IST.
      </AdminHead>

      {error && <Note kind="error">{error}</Note>}
      {done && <Note kind="success">{done}</Note>}
      {jobs?.filter((j) => j.missed).map((j) => (
        <Note key={j.id} kind="warning">{j.name} didn&apos;t run at its scheduled time ({when(j.last_slot)}). Check Vercel → Cron Jobs, or use Run now.</Note>
      ))}

      {!jobs ? (!error && <div className="center" style={{ padding: 48 }}><Spinner /></div>) : (
        <>
          <section className="adm-card">
            <div className="adm-card-head">
              <h2>Scheduled jobs</h2>
              <span className="adm-muted adm-small">{jobs.length} job{jobs.length === 1 ? '' : 's'} · from vercel.json</span>
            </div>
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr>
                  <th>Job</th><th>Schedule</th><th>Latest pass</th><th>Status</th><th>Progress</th><th>Last complete</th><th>Next run</th><th />
                </tr></thead>
                <tbody>
                  {jobs.map((j) => {
                    const latest = j.passes[0]
                    return (
                      <tr key={j.id}>
                        <td className="wrap">
                          <div className="adm-job"><strong>{j.name}</strong><span className="adm-muted adm-small">→ {j.writes.replace('poa_references.', '')}</span></div>
                        </td>
                        <td className="wrap"><div className="adm-when"><span>{j.schedule_text}</span><span><code className="adm-code">{j.schedules[0]}</code> UTC</span></div></td>
                        <td><When iso={latest?.started_at} now={now} /></td>
                        <td><PassStatus pass={latest} /></td>
                        <td>{latest ? <Progress pass={latest} /> : '—'}</td>
                        <td><When iso={j.last_complete} now={now} /></td>
                        <td><When iso={j.next_run} now={now} /></td>
                        <td className="num">
                          <button className="adm-btn" onClick={() => runNow(j)} disabled={running !== null}
                            title={latest && latest.state !== 'complete' && latest.kind === 'all' ? 'Carries on the unfinished pass' : 'Starts a new pass'}>
                            {running === j.id ? <><Spinner /> Running…</> : <><Icon name="play" size={13} />Run now</>}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {jobs.map((j) => (
            <section key={j.id} className="adm-card">
              <div className="adm-card-head">
                <h2>Run history · {j.name}</h2>
                <span className="spacer" />
                <span className="adm-muted adm-small">One row per pass, latest {j.passes.length} · fp_funds holds {j.passes[0]?.stored ?? '—'} funds · click a row for its parts</span>
              </div>
              <p className="adm-muted adm-small" style={{ padding: '0 20px 14px' }}>{j.description}</p>
              {j.passes.length === 0 ? <div className="adm-card-foot">No runs yet.</div> : (
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <thead><tr>
                      <th>Started</th><th>Started by</th><th>Status</th><th>Progress</th><th className="num">Parts</th><th className="num">Took</th>
                      <th className="num">Added</th><th className="num">Removed</th><th className="num">Now inactive</th><th className="num">Failed</th><th />
                    </tr></thead>
                    <tbody>
                      {j.passes.map((p) => {
                        const key = `${j.id}-${p.id}`
                        const removed = p.removed.length + p.left_scheme_master.length
                        const failed = p.failed.length + p.incomplete.length
                        const isOpen = open === key
                        return (
                          <Fragment key={key}>
                            <tr className="click" onClick={() => setOpen(isOpen ? null : key)}>
                              <td><When iso={p.started_at} now={now} /></td>
                              <td><span className="adm-trigger"><Icon name={p.trigger === 'schedule' ? 'clock' : 'play'} size={13} />{p.trigger === 'schedule' ? 'Schedule' : 'Manual'}</span></td>
                              <td><PassStatus pass={p} /></td>
                              <td><Progress pass={p} /></td>
                              <td className="num">{p.parts.length}</td>
                              <td className="num">{took(p.took_ms)}</td>
                              <td className={`num ${p.added.length ? 'strong' : 'adm-muted'}`}>{p.added.length}</td>
                              <td className={`num ${removed ? 'strong' : 'adm-muted'}`}>{removed}</td>
                              <td className={`num ${p.became_inactive.length ? 'strong' : 'adm-muted'}`}>{p.became_inactive.length}</td>
                              <td className={`num ${failed ? 'strong' : 'adm-muted'}`}>{failed}</td>
                              <td className="num adm-muted"><span style={{ display: 'inline-flex', transform: isOpen ? 'rotate(90deg)' : undefined }}><Icon name="chevron" size={14} /></span></td>
                            </tr>
                            {isOpen && (
                              <tr className="detail"><td colSpan={11}>
                                <div className="adm-pass">
                                  {p.note && <div className={p.state === 'failed' || p.state === 'unfinished' ? 'adm-danger' : 'adm-muted'}>{p.note}</div>}
                                  <div className="adm-muted">
                                    Checked {n(p.checked)} ISINs from {time(p.started_at)} to {time(p.last_at)}
                                    {p.kind === 'all' ? ` · ${n(p.not_on_finprim)} not on FinPrim (skipped)` : ''}
                                  </div>
                                  <List label="Added (new on FinPrim)" items={p.added} />
                                  <List label="Removed (FinPrim no longer returns them)" items={p.removed} />
                                  <List label="Removed (no longer in scheme_master)" items={p.left_scheme_master} />
                                  <List label="Now inactive on FinPrim" items={p.became_inactive} />
                                  <List label="Active again on FinPrim" items={p.became_active} />
                                  <List label="Incomplete answer from FinPrim (not saved)" items={p.incomplete} />
                                  <List label="FinPrim didn’t answer (checked again next pass)" items={p.failed} />
                                  <table className="adm-table adm-parts">
                                    <thead><tr>
                                      <th>Part</th><th>Ran</th><th>Started by</th><th className="num">Took</th><th className="num">Checked</th>
                                      <th className="num">Done so far</th><th className="num">Failed</th><th>Result</th>
                                    </tr></thead>
                                    <tbody>
                                      {p.parts.map((r) => {
                                        const res = partResult(r)
                                        const resumed = (r.part ?? 1) > 1 && r.hop === 1
                                        return (
                                          <tr key={r.at}>
                                            <td>{r.part ?? '—'}</td>
                                            <td>{time(r.at)}</td>
                                            <td className="adm-muted">{resumed ? (r.trigger === 'schedule' ? 'Scheduled resume' : 'Resumed by hand') : r.part === 1 ? (r.trigger === 'schedule' ? 'Schedule' : 'By hand') : 'Previous part'}</td>
                                            <td className="num">{took(r.took_ms)}</td>
                                            <td className="num">{r.checked === null ? '—' : n(r.checked)}</td>
                                            <td className="num">{r.pass_done === null ? '—' : n(r.pass_done)}</td>
                                            <td className="num">{r.failed.length + r.incomplete.length}</td>
                                            <td className={`wrap ${res.tone === 'bad' ? 'adm-danger' : res.tone === 'ok' ? '' : 'adm-muted'}`}>{res.text}</td>
                                          </tr>
                                        )
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </td></tr>
                            )}
                          </Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="adm-card-foot">Reads {j.reads}. Each part is logged in poa_app.poa_api_logs (path cron:/api/cron/funds-sync); a pass is the parts that share a chain. Scheduled by Vercel; on the Hobby plan a job starts within its hour.</div>
            </section>
          ))}
        </>
      )}
    </>
  )
}
