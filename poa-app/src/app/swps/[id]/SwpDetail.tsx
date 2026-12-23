'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, errorText, fmtDateTime, inr, REDEMPTION_LABEL, SIP_LABEL, usePolling, type Swp } from '@/lib/client'
import { Button, Loading, Note, Screen, Spinner, TextField } from '@/components/ui'
import OtpConfirm from '@/components/OtpConfirm'

// One SWP (src/lib/swps.ts), a fixed amount paid out every month. GET /api/swps/[id] gives `step`:
//   checking   FinPrim is reviewing it                    → polls
//   confirm    OTP to your mobile → POST /confirm
//   starting   confirmed; FinPrim is activating it        → polls
//   active     FinPrim makes a redemption each month by itself
//   completed / failed / cancelled
const POLL: Partial<Record<Swp['step'], number>> = { checking: 3000, starting: 3000 }
type Change = (s: Swp) => void

export default function SwpDetail({ id }: { id: string }) {
  const [swp, setSwp] = useState<Swp | null>(null)
  const [error, setError] = useState('')
  // FinPrim can answer a cancel with the SWP still active and cancel it a few seconds later (as for SIPs): check until then.
  const [cancelling, setCancelling] = useState(false)
  useEffect(() => { api<{ swp: Swp }>(`/api/swps/${id}`).then((d) => setSwp(d.swp), (e) => setError(errorText(e))) }, [id])
  const open = Boolean(swp && ['checking', 'confirm', 'starting', 'active'].includes(swp.step))
  const every = swp ? (cancelling && open ? 3000 : POLL[swp.step]) : undefined
  usePolling(async () => {
    const d = await api<{ swp: Swp }>(`/api/swps/${id}`)
    setSwp(d.swp)
    return cancelling ? !['checking', 'confirm', 'starting', 'active'].includes(d.swp.step) : !POLL[d.swp.step]
  }, every ?? 4000, Boolean(every))

  if (!swp) return error ? <Screen back="/holdings" title="SWP"><Note kind="error">{error}</Note></Screen> : <Loading />
  const tag = SIP_LABEL[swp.step]
  return (
    <Screen roomy back="/holdings" title="SWP">
      <div className="stack" style={{ gap: 4 }}>
        <span className="dim small">{swp.fund.fund_house}</span>
        <h1 style={{ fontSize: 22 }}>{swp.fund.name}</h1>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 28 }}>{inr(swp.amount)}<span className="dim small"> a month</span></strong>
          <span className={`badge ${tag.tone}`}>{tag.label}</span>
        </div>
      </div>

      {cancelling && open ? <Waiting text="Cancelling your SWP…" /> : <StepPanel swp={swp} onChange={setSwp} />}

      <dl className="card kv cols">
        <dt>Paid on</dt><dd>Day {swp.installment_day} of every month</dd>
        <dt>Payouts</dt><dd>{swp.number_of_installments ?? '—'}{swp.remaining_installments !== null ? ` (${swp.remaining_installments} left)` : ''}</dd>
        {swp.start_date && <><dt>Starts</dt><dd>{swp.start_date}</dd></>}
        {swp.end_date && <><dt>Ends</dt><dd>{swp.end_date}</dd></>}
        {swp.step === 'active' && <><dt>Next payout</dt><dd>{swp.next_installment_date ?? '—'}</dd></>}
        {swp.pays_to && <><dt>Pays to</dt><dd>{swp.pays_to}</dd></>}
        <dt>Folio</dt><dd>{swp.folio_number ?? '—'}</dd>
        <dt>Set up</dt><dd>{fmtDateTime(swp.created_at)}</dd>
      </dl>

      {(swp.step === 'active' || Boolean(swp.instalments?.length)) && <Payouts swp={swp} />}
      {swp.step === 'active' && !cancelling && <SkipForm swp={swp} onChange={setSwp} />}
      {open && !cancelling && <CancelForm swp={swp} onChange={(s) => { setSwp(s); setCancelling(true) }} />}
      <Link className="btn" href="/holdings">Holdings</Link>
    </Screen>
  )
}

function Waiting({ text }: { text: string }) {
  return <div className="row" style={{ gap: 10 }}><Spinner /><span className="dim">{text}</span></div>
}

function StepPanel({ swp, onChange }: { swp: Swp; onChange: Change }) {
  switch (swp.step) {
    case 'checking': return <Waiting text="Checking your SWP with the fund platform. This usually takes under a minute." />
    case 'confirm': return (
      <OtpConfirm<{ swp: Swp }> path={`/api/swps/${swp.id}`} title="Confirm your SWP" button="Confirm SWP" onDone={(d) => onChange(d.swp)}>
        {inr(swp.amount)} on day {swp.installment_day} of every month, {swp.number_of_installments} times{swp.pays_to ? `, paid into ${swp.pays_to}` : ''}.
      </OtpConfirm>
    )
    case 'starting': return <Waiting text="Confirmed. Starting your SWP…" />
    case 'active': return <Note kind="success">Your SWP is running. Units are sold each month and the money is paid into {swp.pays_to ?? 'your registered bank account'}.</Note>
    case 'completed': return <Note kind="success">All payouts are done.</Note>
    case 'failed': return (
      <div className="stack">
        <Note kind="error">This SWP didn&apos;t start: {swp.failure}</Note>
        <Link className="btn primary" href={`/redeem/${swp.isin}?${new URLSearchParams({ folio: swp.folio_number ?? '', mode: 'swp' })}`}>Start a new SWP</Link>
      </div>
    )
    case 'cancelled': return <Note>This SWP is cancelled{swp.cancelled_at ? ` (${fmtDateTime(swp.cancelled_at)})` : ''}. No more units will be sold for it.</Note>
  }
}

function Payouts({ swp }: { swp: Swp }) {
  return (
    <div className="card stack">
      <strong>Payouts</strong>
      {!swp.instalments?.length && <span className="dim small">None yet. The first is on {swp.next_installment_date ?? swp.start_date ?? 'its start date'}.</span>}
      {swp.instalments?.map((i) => {
        const tag = REDEMPTION_LABEL[i.step]
        return (
          <Link key={i.id} href={`/redemptions/${i.id}`} className="row" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 10, textDecoration: 'none' }}>
            <span>{i.scheduled_on ?? '—'} · {inr(i.redeemed_amount ?? i.amount, i.redeemed_amount !== null ? 2 : 0)}</span>
            <span className={`badge ${tag.tone}`}>{tag.label}</span>
          </Link>
        )
      })}
    </div>
  )
}

function SkipForm({ swp, onChange }: { swp: Swp; onChange: Change }) {
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  if (!open) return (
    <>
      {done && <Note kind="success">{done}</Note>}
      <button type="button" className="link small" onClick={() => setOpen(true)}>Skip some payouts</button>
    </>
  )
  async function skip(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      onChange((await api<{ swp: Swp }>(`/api/swps/${swp.id}/skip`, { json: { from, to } })).swp)
      setDone(`Payouts from ${from} to ${to} will be skipped.`); setOpen(false)
    } catch (err) {
      const d = (err as { details?: Record<string, string[]> }).details
      setError(d?.from?.[0] ?? d?.to?.[0] ?? errorText(err))
    } finally { setBusy(false) }
  }
  return (
    <form className="card stack" onSubmit={skip}>
      <strong>Skip payouts</strong>
      <div className="form-grid">
        <TextField label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <span className="dim small">At least two days ahead. The SWP continues after the end date.</span>
      {error && <Note kind="error">{error}</Note>}
      <div className="form-grid">
        <Button type="submit" loading={busy} disabled={!from || !to}>Skip these payouts</Button>
        <Button type="button" onClick={() => setOpen(false)} disabled={busy}>Never mind</Button>
      </div>
    </form>
  )
}

function CancelForm({ swp, onChange }: { swp: Swp; onChange: Change }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!open) return <button type="button" className="link small" onClick={() => setOpen(true)}>Cancel this SWP</button>
  async function cancel() {
    setBusy(true); setError('')
    try { onChange((await api<{ swp: Swp }>(`/api/swps/${swp.id}/cancel`, { method: 'POST' })).swp) }
    catch (err) { setError(errorText(err)); setBusy(false) }
  }
  return (
    <div className="card stack">
      <strong>Cancel this SWP?</strong>
      <span className="dim small">No more monthly payouts. Your remaining units stay invested.</span>
      {error && <Note kind="error">{error}</Note>}
      <div className="form-grid">
        <Button onClick={cancel} loading={busy}>Cancel SWP</Button>
        <Button onClick={() => setOpen(false)} disabled={busy}>Keep it</Button>
      </div>
    </div>
  )
}
