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
  part: number | null; stopped: string | null
}
type Job = {
  id: string; name: string; description: string; schedules: string[]; schedule_text: string; route: string; reads: string; writes: string
  next_run: string; last_slot: string; missed: boolean; last_run: Run | null; last_scheduled_run: Run | null; runs: Run[]
}

const DATE = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })
const TIME = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true })
const when = (iso: string) => `${DATE.format(new Date(iso))}, ${TIME.format(new Date(iso))}`
function ago(iso: string, now: number) {
  const mins = Math.round((now - new Date(iso).getTime()) / 60_000)
  const fmt = (m: number) => (m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`)
  return mins >= 0 ? `${fmt(Math.max(mins, 1))} ago` : `in ${fmt(-mins)}`
}
const n = (v: number) => v.toLocaleString('en-IN')
const took = (ms: number | null) => (ms === null ? '—' : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${(ms / 60_000).toFixed(1)} min`)

function Status({ run }: { run: Run | null }) {
  if (!run) return <StatusPill tone="idle">Not run yet</StatusPill>
  if (run.status === 'success') return <StatusPill tone="ok">Success</StatusPill>
  if (run.status === 'partial') return <StatusPill tone="warn">Partial</StatusPill>
  return <StatusPill tone="bad">Failed</StatusPill>
}

/** A date with how long ago (or until) under it. */
function When({ iso, now }: { iso: string | null | undefined; now: number }) {
  if (!iso) return <span className="adm-muted">—</span>
  return <span className="adm-when"><span>{when(iso)}</span><span>{ago(iso, now)}</span></span>
}

// Admin → Cron Jobs: what runs on a schedule, when it last ran, what it did, and a "Run now" button.
// Data: GET /api/admin/cron (run rows in poa_app.poa_api_logs). Run now: POST /api/admin/cron/[job]/run.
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
      const { result } = await api<{ result: { checked: number; added: string[]; removed: string[]; pass_done: number; isins_total: number; took_ms: number } }>(`/api/admin/cron/${job.id}/run`, { json: {} })
      setDone(`${job.name}: part 1 checked ${n(result.checked)} ISIN${result.checked === 1 ? '' : 's'} in ${took(result.took_ms)} (added ${result.added.length}, removed ${result.removed.length}). `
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
                  <th>Job</th><th>Schedule</th><th>Last run</th><th>Status</th><th>Next run</th>
                  <th className="num">Checked</th><th className="num">Added</th><th />
                </tr></thead>
                <tbody>
                  {jobs.map((j) => (
                    <tr key={j.id}>
                      <td className="wrap">
                        <div className="adm-job"><strong>{j.name}</strong><span className="adm-muted adm-small">→ {j.writes.replace('poa_references.', '')}</span></div>
                      </td>
                      <td><div className="adm-when"><span>{j.schedule_text}</span><span><code className="adm-code">{j.schedules[0]}</code> UTC · parts run back to back</span></div></td>
                      <td><When iso={j.last_run?.at} now={now} /></td>
                      <td><Status run={j.last_run} /></td>
                      <td><When iso={j.next_run} now={now} /></td>
                      <td className="num">{j.last_run?.checked ?? '—'}</td>
                      <td className="num strong">{j.last_run ? j.last_run.added.length : '—'}</td>
                      <td className="num">
                        <button className="adm-btn" onClick={() => runNow(j)} disabled={running !== null}>
                          {running === j.id ? <><Spinner /> Running…</> : <><Icon name="play" size={13} />Run now</>}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {jobs.map((j) => (
            <section key={j.id} className="adm-card">
              <div className="adm-card-head">
                <h2>Run history · {j.name}</h2>
                <span className="spacer" />
                <span className="adm-muted adm-small">Last {j.runs.length} runs · fp_funds now holds {j.runs[0]?.stored ?? '—'} funds
                  {j.runs[0]?.isins_total ? ` · this pass is at ${n(j.runs[0].pass_done ?? 0)} of ${n(j.runs[0].isins_total)}` : ''}</span>
              </div>
              <p className="adm-muted adm-small" style={{ padding: '0 20px 14px' }}>{j.description}</p>
              {j.runs.length === 0 ? <div className="adm-card-foot">No runs yet.</div> : (
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <thead><tr>
                      <th>When</th><th>Started by</th><th>Status</th><th className="num">Took</th>
                      <th className="num">Checked</th><th className="num">Added</th><th className="num">Removed</th><th className="num">Now inactive</th>
                      <th className="num">Not on FinPrim</th><th className="num">Failed</th><th className="num">Pass</th><th />
                    </tr></thead>
                    <tbody>
                      {j.runs.map((r) => {
                        const key = `${j.id}-${r.at}`
                        const removed = r.removed.length + r.left_scheme_master.length
                        const more = Boolean(r.error || r.stopped || r.added.length || removed || r.became_inactive.length || r.became_active.length
                          || r.incomplete.length || r.failed.length)
                        return (
                          <Fragment key={key}>
                            <tr className={more ? 'click' : ''} onClick={() => more && setOpen(open === key ? null : key)}>
                              <td><When iso={r.at} now={now} /></td>
                              <td><span className="adm-trigger"><Icon name={r.trigger === 'schedule' ? 'clock' : 'play'} size={13} />{r.trigger === 'schedule' ? 'Schedule' : 'Manual'}{r.part ? ` · part ${r.part}` : ''}</span></td>
                              <td><Status run={r} /></td>
                              <td className="num">{took(r.took_ms)}</td>
                              <td className="num">{r.checked === null ? '—' : n(r.checked)}</td>
                              <td className="num strong">{r.added.length}</td>
                              <td className="num">{removed}</td>
                              <td className="num">{r.became_inactive.length}</td>
                              <td className="num">{n(r.not_on_finprim)}</td>
                              <td className="num">{r.failed.length + r.incomplete.length}</td>
                              <td className="num adm-muted">{r.kind === 'new' ? 'new only' : r.isins_total ? `${n(r.pass_done ?? 0)} / ${n(r.isins_total)}${r.pass_completed ? ' ✓' : ''}` : '—'}</td>
                              <td className="num adm-muted">{more && <span style={{ display: 'inline-flex', transform: open === key ? 'rotate(90deg)' : undefined }}><Icon name="chevron" size={14} /></span>}</td>
                            </tr>
                            {open === key && (
                              <tr className="detail"><td colSpan={12}>
                                {r.error && <div style={{ color: 'var(--danger)' }}>Error: {r.error}</div>}
                                {r.stopped && <div style={{ color: 'var(--danger)' }}>The pass stopped here: {r.stopped}. Use Run now to start a new pass.</div>}
                                {r.added.length > 0 && <div>Added (new on FinPrim): {r.added.join(', ')}</div>}
                                {r.removed.length > 0 && <div>Removed (FinPrim no longer returns them): {r.removed.join(', ')}</div>}
                                {r.left_scheme_master.length > 0 && <div>Removed (no longer in scheme_master): {r.left_scheme_master.join(', ')}</div>}
                                {r.became_inactive.length > 0 && <div>Now inactive on FinPrim: {r.became_inactive.join(', ')}</div>}
                                {r.became_active.length > 0 && <div>Active again on FinPrim: {r.became_active.join(', ')}</div>}
                                {r.incomplete.length > 0 && <div>Incomplete answer from FinPrim (not saved): {r.incomplete.join(', ')}</div>}
                                {r.failed.length > 0 && <div>FinPrim didn&apos;t answer (checked again next pass): {r.failed.join(', ')}</div>}
                              </td></tr>
                            )}
                          </Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="adm-card-foot">Reads {j.reads}. Each run is logged in poa_app.poa_api_logs. Scheduled by Vercel; on the Hobby plan a job starts within its hour.</div>
            </section>
          ))}
        </>
      )}
    </>
  )
}
