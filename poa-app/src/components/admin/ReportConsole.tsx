'use client'

import { useEffect, useMemo, useState } from 'react'
import { api, errorText } from '@/lib/client'
import { docLink, fieldsFor, resourceByKey } from '@/lib/fp/catalog'
import { validate, type FieldErrors } from '@/lib/fp/validate'
import { DataTable } from './DataTable'
import { FieldForm, toBody, type Values } from './FieldForm'
import { JsonPanel, type CallResult } from './JsonPanel'

// One FinPrim "Other Reports" report: filters → Run → the rows FinPrim returned. Every run's rows are saved in the
// report's own collection (fp_report_<name>, one document per row); "Saved runs" reloads any earlier run from there.

type Row = Record<string, unknown>
type Run = { run_id: string; ran_at: string; filters: Record<string, unknown>; row_count: number }
type Saved = { runs: Run[]; run_id: string | null; rows: Row[]; collection: string | null }
type RunResult = CallResult & {
  report_run: { run_id: string | null; row_count: number; inserted?: number; updated?: number; unchanged?: number } | null
}

const filtersText = (f: Record<string, unknown>) =>
  Object.entries(f).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(', ') : String(v)}`).join(' · ') || 'no filters'
const when = (s: string) => new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function ReportConsole({ resourceKey }: { resourceKey: string }) {
  const resource = resourceByKey(resourceKey)
  const op = resource?.ops.find((o) => o.kind === 'report')
  const fields = useMemo(() => (resource && op ? fieldsFor(resource, op) : []), [resource, op])
  const [values, setValues] = useState<Values>({})
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [last, setLast] = useState<RunResult | null>(null)
  // Which saved run to show ('' = the latest) and a counter that reloads the saved runs after each Run.
  const [pick, setPick] = useState('')
  const [version, setVersion] = useState(0)
  const [saved, setSaved] = useState<Saved | null>(null)

  useEffect(() => {
    let alive = true
    api<Saved>(`/api/admin/reports/${resourceKey}${pick ? `?run_id=${encodeURIComponent(pick)}` : ''}`)
      .then((d) => { if (alive) setSaved(d) }, (e) => { if (alive) setError(errorText(e)) })
    return () => { alive = false }
  }, [resourceKey, pick, version])

  if (!resource?.report || !op) return <div className="fpc-body"><div className="note error">Unknown report</div></div>

  const source = resource.report.source === 'app' ? 'the app\'s KYC records' : 'FinPrim'

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const errs = validate(fields, values)
    setFieldErrors(errs)
    if (Object.keys(errs).length) { setError('Fix the fields marked in red, then run again.'); return }
    setBusy(true); setError(''); setInfo(''); setLast(null)
    try {
      const r = await api<RunResult>(`/api/admin/reports/${resourceKey}`, { json: { body: toBody(fields, values) } })
      setLast(r)
      if (r.status >= 400) {
        const msg = (r.response as { error?: { message?: string }; errors?: unknown } | null)?.error?.message
        setError(`FinPrim answered ${r.status}${msg ? `: ${msg.replace(/_/g, ' ')}` : ''}. Nothing was saved.`)
      } else if (r.report_run && resource!.report!.unique) {
        const x = r.report_run
        setInfo(x.row_count
          ? `${x.row_count} row${x.row_count === 1 ? '' : 's'} from ${source}: ${x.inserted ?? 0} new, ${x.updated ?? 0} changed, ${x.unchanged ?? 0} already saved as they are.`
          : `${source === 'FinPrim' ? 'FinPrim returned' : 'The report found'} no rows for these filters, so nothing changed.`)
        setVersion((v) => v + 1)
      } else if (r.report_run) {
        setInfo(r.report_run.row_count
          ? `${r.report_run.row_count} row${r.report_run.row_count === 1 ? '' : 's'} saved in ${resource!.collection}.`
          : 'FinPrim returned no rows for these filters, so nothing was saved.')
        setPick(r.report_run.row_count ? r.report_run.run_id ?? '' : '')
        setVersion((v) => v + 1)
      }
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const current = saved?.runs.find((x) => x.run_id === saved.run_id)
  const unique = resource.report.unique
  const statusField = resource.columns.includes('state') ? 'state' : undefined

  return (
    <div className="fpc-body">
      <div className="fpc-title">
        <span className="fpc-crumb">{resource.group}</span>
        <h1>{resource.label}</h1>
        {resource.note && <p className="dim">{resource.note}</p>}
      </div>

      <form className="fpc-op" onSubmit={submit}>
        <div className="fpc-op-head">
          <span className={`fpc-method ${op.method.toLowerCase()}`}>{op.method}</span>
          <code>{op.path || 'built by this app'}</code>
          <span className="spacer" />
          {op.path && <a className="fpc-link" href={docLink(op)} target="_blank" rel="noreferrer">Docs ↗</a>}
        </div>
        <FieldForm fields={fields} values={values} errors={fieldErrors}
          onChange={(k, v) => { setValues((s) => ({ ...s, [k]: v })); setFieldErrors((x) => { if (!x[k]) return x; const n = { ...x }; delete n[k]; return n }) }} />
        {info && <div className="note">{info}</div>}
        {error && <div className="note error">{error}</div>}
        <div className="fpc-actions">
          <button type="button" className="fpc-textbtn" onClick={() => { setValues({}); setFieldErrors({}) }}>Reset</button>
          <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Running…' : 'Run report'}</button>
        </div>
        {last && <JsonPanel title={`${source === 'FinPrim' ? 'FinPrim response' : 'Report output'} (${last.status}, ${last.ms} ms)`} value={last.response} open={false} />}
      </form>

      <div className="fpc-op">
        <div className="fpc-meta">
          <strong>{unique ? 'Saved rows' : 'Saved runs'}</strong>
          <span className="dim small">{resource.collection}</span>
          <span className="spacer" />
          {!unique && saved && saved.runs.length > 0 && (
            <select className="input" aria-label="Saved run" value={saved.run_id ?? ''} onChange={(e) => setPick(e.target.value)}>
              {saved.runs.map((x) => (
                <option key={x.run_id} value={x.run_id}>{when(x.ran_at)} · {x.row_count} row{x.row_count === 1 ? '' : 's'} · {filtersText(x.filters)}</option>
              ))}
            </select>
          )}
        </div>
        {!saved ? <p className="dim small">Loading…</p>
          : unique ? (
            saved.rows.length ? (
              <>
                <p className="dim small">One row per {unique}, with the values from the latest run that changed it. Running again updates these rows; it never adds copies.</p>
                <DataTable title={resource.label} rows={saved.rows} columns={[...resource.columns, 'updated_at']} statusField={statusField} />
              </>
            ) : <p className="dim small">Nothing saved yet. Run the report; each row {source === 'FinPrim' ? 'FinPrim returns' : 'it finds'} is saved once here.</p>
          )
          : !saved.runs.length ? <p className="dim small">No saved runs yet. Run the report; any rows FinPrim returns are saved here.</p>
          : (
            <>
              {current && <p className="dim small">Run on {when(current.ran_at)} with {filtersText(current.filters)}.</p>}
              <DataTable title={resource.label} rows={saved.rows} columns={resource.columns} statusField={statusField} />
            </>
          )}
      </div>
    </div>
  )
}
