'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, errorText, fieldErrors, fmtDateTime, FREQUENCY_LABEL, inr, ORDER_LABEL, SIP_LABEL, usePolling, useTestLoginCode, type Sip, type SipInstalment } from '@/lib/client'
import { Button, Note, Loading, Screen, SelectField, Spinner, TextField } from '@/components/ui'

// One SIP (src/lib/sips.ts). GET /api/sips/[id] gives `step`:
//   checking   FinPrim is reviewing the SIP                → polls
//   confirm    OTP to your mobile → POST /confirm (consent, state: confirmed)
//   starting   confirmed; FinPrim is activating it         → polls
//   active     instalments run; each is debited from the UPI Autopay mandate (opening this page debits unpaid ones)
//   completed / failed / cancelled
const POLL: Partial<Record<Sip['step'], number>> = { checking: 3000, starting: 3000, active: 20000 }

// Same words as poa_app.consents type order_consent (src/lib/consents.ts); recorded when the OTP is checked.
const CONSENT_TEXT = 'I confirm the mutual fund orders I place with an OTP sent to my registered mobile number, and authorise ' +
  'Cybrilla and its partners to process them and collect the payment from my registered bank account.'

// FinPrim's cancellation codes (src/lib/sips.ts CANCEL_REASONS).
const REASONS: [string, string][] = [
  ['invest_later', 'I want to invest later'], ['amount_not_available', 'I don’t have the money for it right now'],
  ['investment_returns_not_as_expected', 'Returns aren’t what I expected'], ['switch_to_other_scheme', 'I want to switch to another fund'],
  ['investment_goal_complete', 'My goal is reached'], ['mandate_not_ready', 'My mandate isn’t ready'],
  ['exit_load_not_as_expected', 'The exit load isn’t what I expected'], ['fund_manager_changed', 'The fund manager changed'],
  ['customer_support_not_satisfactory', 'Unhappy with the support'], ['amc_support_not_satisfactory', 'Unhappy with the fund house’s support'],
  ['custom_reason', 'Another reason'],
]

export default function SipDetail({ id }: { id: string }) {
  const [sip, setSip] = useState<Sip | null>(null)
  const [error, setError] = useState('')
  // FinPrim answers a cancel with the plan still active and cancels it a few seconds later: check often until then.
  const [cancelling, setCancelling] = useState(false)

  useEffect(() => { api<{ sip: Sip }>(`/api/sips/${id}`).then((d) => setSip(d.sip), (e) => setError(errorText(e))) }, [id])
  const every = sip ? (cancelling && sip.step === 'active' ? 3000 : POLL[sip.step]) : undefined
  usePolling(async () => {
    const d = await api<{ sip: Sip }>(`/api/sips/${id}`)
    setSip(d.sip)
    return !POLL[d.sip.step] || (cancelling && d.sip.step !== 'active')
  }, every ?? 4000, Boolean(every))

  if (!sip) return error ? <Screen back="/sips" title="SIP"><Note kind="error">{error}</Note></Screen> : <Loading />
  const tag = SIP_LABEL[sip.step]
  const when = sip.frequency === 'monthly' ? `Monthly on day ${sip.installment_day}` : FREQUENCY_LABEL[sip.frequency] ?? sip.frequency

  return (
    <Screen roomy back="/sips" title="SIP">
      <div className="stack" style={{ gap: 4 }}>
        <span className="dim small">{sip.fund.fund_house}</span>
        <h1 style={{ fontSize: 22 }}>{sip.fund.name}</h1>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 28 }}>{inr(sip.amount)}<span className="dim small"> each</span></strong>
          <span className={`badge ${tag.tone}`}>{tag.label}</span>
        </div>
      </div>

      {sip.problems.map((p) => <Note key={p} kind="warning">{p}</Note>)}
      <StepPanel sip={sip} onChange={setSip} />

      <dl className="card kv cols">
        <dt>How often</dt><dd>{when}</dd>
        <dt>Instalments</dt><dd>{sip.number_of_installments ?? '—'}{sip.remaining_installments !== null ? ` (${sip.remaining_installments} left)` : ''}</dd>
        <dt>Starts</dt><dd>{sip.start_date ?? '—'}</dd>
        <dt>Ends</dt><dd>{sip.end_date ?? '—'}</dd>
        {sip.step === 'active' && <><dt>Next instalment</dt><dd>{sip.next_installment_date ?? '—'}</dd></>}
        <dt>Pays from</dt><dd>{sip.mandate ? `UPI Autopay ${sip.mandate.umrn ?? `#${sip.mandate.id}`} · up to ${inr(sip.mandate.limit)}` : '—'}</dd>
        <dt>Set up</dt><dd>{fmtDateTime(sip.created_at)}</dd>
        <dt>SIP id</dt><dd className="small">{sip.id}</dd>
      </dl>

      {(sip.step === 'active' || sip.instalments.length > 0) && <Instalments sip={sip} onChange={setSip} />}
      {sip.step === 'active' && <SkipForm sip={sip} onChange={setSip} />}
      {['checking', 'confirm', 'starting', 'active'].includes(sip.step) && !cancelling && <CancelForm sip={sip} onChange={(s) => { setSip(s); setCancelling(true) }} />}
      {cancelling && sip.step === 'active' && <Waiting text="Cancelling your SIP…" />}
      <Link className="btn" href="/sips">All SIPs</Link>
    </Screen>
  )
}

function StepPanel({ sip, onChange }: { sip: Sip; onChange: (s: Sip) => void }) {
  switch (sip.step) {
    case 'checking': return <Waiting text="Checking your SIP with the fund platform. This usually takes under a minute." />
    case 'confirm': return <ConfirmStep sip={sip} onChange={onChange} />
    case 'starting': return <Waiting text="Confirmed. Starting your SIP…" />
    case 'active': return <Note kind="success">Your SIP is running. Each instalment is debited from your bank account by UPI Autopay.</Note>
    case 'completed': return <Note kind="success">All instalments are done.</Note>
    case 'failed': return (
      <div className="stack">
        <Note kind="error">This SIP didn&apos;t start: {sip.failure}</Note>
        <Link className="btn primary" href={`/invest/${sip.isin}?mode=sip`}>Start a new SIP</Link>
      </div>
    )
    case 'cancelled': return <Note>This SIP is cancelled{sip.cancelled_at ? ` (${fmtDateTime(sip.cancelled_at)})` : ''}. No more instalments will be debited.</Note>
  }
}

function Waiting({ text }: { text: string }) {
  return <div className="row" style={{ gap: 10 }}><Spinner /><span className="dim">{text}</span></div>
}

/** OTP to the investor's mobile, then confirm: consent and state: confirmed in one request. */
function ConfirmStep({ sip, onChange }: { sip: Sip; onChange: (s: Sip) => void }) {
  const testCode = useTestLoginCode()
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [otp, setOtp] = useState('')
  const [busy, setBusy] = useState<'otp' | 'confirm' | null>(null)
  const [error, setError] = useState('')
  const [otpError, setOtpError] = useState('')

  async function sendOtp() {
    setBusy('otp'); setError('')
    try { setSentTo((await api<{ mobile: string }>(`/api/sips/${sip.id}/otp`, { method: 'POST', json: {} })).mobile) }
    catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }
  async function confirm(e: React.FormEvent) {
    e.preventDefault()
    setBusy('confirm'); setError(''); setOtpError('')
    try { onChange((await api<{ sip: Sip }>(`/api/sips/${sip.id}/confirm`, { json: { otp } })).sip) }
    catch (err) { const f = fieldErrors(err).otp?.[0]; if (f) setOtpError(f); else setError(errorText(err)) }
    finally { setBusy(null) }
  }

  return (
    <form className="card stack" onSubmit={confirm}>
      <h2>Confirm your SIP</h2>
      <p className="dim small">{inr(sip.amount)} per instalment, {sip.number_of_installments} instalments, debited by UPI Autopay.</p>
      {!sentTo ? <Button primary type="button" onClick={sendOtp} loading={busy === 'otp'}>Send OTP to confirm</Button> : (
        <>
          <div className="form-grid">
            <TextField label={`OTP sent to ${sentTo}`} inputMode="numeric" autoComplete="one-time-code" value={otp} error={otpError}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))} hint={testCode ? `Test mode: the OTP is ${testCode}.` : undefined} />
          </div>
          <p className="dim small">{CONSENT_TEXT}</p>
          <Button primary type="submit" loading={busy === 'confirm'} disabled={otp.length !== 6}>Confirm SIP</Button>
          <button type="button" className="link small" onClick={sendOtp} disabled={busy !== null}>Send the OTP again</button>
        </>
      )}
      {error && <Note kind="error">{error}</Note>}
    </form>
  )
}

/** Each instalment: a purchase FinPrim makes for the SIP, debited from the mandate. Sandbox: make one now, simulate the debit. */
function Instalments({ sip, onChange }: { sip: Sip; onChange: (s: Sip) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  async function run(key: string, path: string, json: unknown = {}) {
    setBusy(key); setError('')
    try { onChange((await api<{ sip: Sip }>(path, { json })).sip) } catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }
  return (
    <div className="card stack">
      <strong>Instalments</strong>
      {sip.instalments.length === 0 && <span className="dim small">None yet. The first is on {sip.next_installment_date ?? sip.start_date ?? 'its start date'}.</span>}
      {sip.instalments.map((i) => <InstalmentRow key={i.id} sip={sip} i={i} busy={busy} run={run} />)}
      {sip.sandbox && sip.step === 'active' && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="dim small">Sandbox: FinPrim makes and debits instalments on their dates by itself. Make the next one now instead, then debit it by hand (an on-the-spot instalment skips FinPrim’s day-before debit).</span>
          <Button onClick={() => run('new', `/api/sips/${sip.id}/instalments`)} loading={busy === 'new'} disabled={busy !== null}>Create next instalment now (sandbox)</Button>
        </div>
      )}
      {error && <Note kind="error">{error}</Note>}
    </div>
  )
}

function InstalmentRow({ sip, i, busy, run }: { sip: Sip; i: SipInstalment; busy: string | null; run: (k: string, p: string, j?: unknown) => void }) {
  const tag = ORDER_LABEL[i.step]
  const base = `/api/sips/${sip.id}/instalments/${i.id}`
  return (
    <div className="stack" style={{ gap: 4, borderTop: '1px solid var(--line, #eee)', paddingTop: 8 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <span>{i.scheduled_on ?? '—'} · {inr(i.amount)}{i.old_id ? <span className="dim small"> · order {i.old_id}</span> : null}</span>
        <span className={`badge ${tag.tone}`}>{tag.label}</span>
      </div>
      <span className="dim small">
        {i.payment ? `Mandate debit #${i.payment.id}: ${i.payment.status.toLowerCase()}` : 'FinPrim debits it from your mandate on its date'}
        {i.units !== null ? ` · ${i.units} units at ${inr(i.nav, 4)}` : ''}{i.traded_on ? ` · traded ${i.traded_on}` : ''}
      </span>
      {i.failure && <span className="error small">{i.failure.message}{i.failure.code ? ` (${i.failure.code})` : ''}</span>}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {i.can_pay && sip.step === 'active' && (
          <Button onClick={() => run(`pay-${i.id}`, `${base}/pay`)} loading={busy === `pay-${i.id}`} disabled={busy !== null}>
            {i.payment ? 'Pay again from mandate' : 'Debit from mandate (sandbox)'}
          </Button>
        )}
        {sip.sandbox && i.step === 'debit' && (
          <>
            <Button primary onClick={() => run(`ok-${i.id}`, `${base}/simulate`, { status: 'SUCCESS' })} loading={busy === `ok-${i.id}`} disabled={busy !== null}>Mark debit paid (sandbox)</Button>
            <Button onClick={() => run(`no-${i.id}`, `${base}/simulate`, { status: 'FAILED' })} loading={busy === `no-${i.id}`} disabled={busy !== null}>Mark debit failed (sandbox)</Button>
          </>
        )}
      </div>
    </div>
  )
}

function SkipForm({ sip, onChange }: { sip: Sip; onChange: (s: Sip) => void }) {
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!open) return <button type="button" className="link small" onClick={() => setOpen(true)}>Skip some instalments</button>
  async function skip(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    try { onChange((await api<{ sip: Sip }>(`/api/sips/${sip.id}/skip`, { json: { from, to } })).sip); setOpen(false) }
    catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  return (
    <form className="card stack" onSubmit={skip}>
      <strong>Skip instalments</strong>
      <div className="form-grid">
        <TextField label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <TextField label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <span className="dim small">At least two days ahead. The SIP continues after the end date.</span>
      {error && <Note kind="error">{error}</Note>}
      <Button type="submit" loading={busy} disabled={!from || !to}>Skip these instalments</Button>
    </form>
  )
}

function CancelForm({ sip, onChange }: { sip: Sip; onChange: (s: Sip) => void }) {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('invest_later')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!open) return <button type="button" className="link small" onClick={() => setOpen(true)}>Cancel this SIP</button>
  async function cancel(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    try { onChange((await api<{ sip: Sip }>(`/api/sips/${sip.id}/cancel`, { json: { cancellation_code: code, ...(code === 'custom_reason' ? { reason } : {}) } })).sip); setOpen(false) }
    catch (err) { setError(errorText(err)) } finally { setBusy(false) }
  }
  return (
    <form className="card stack" onSubmit={cancel}>
      <strong>Cancel this SIP</strong>
      <SelectField label="Why?" placeholder={null} value={code} onChange={setCode} options={REASONS.map(([value, label]) => ({ value, label }))} />
      {code === 'custom_reason' && <TextField label="Your reason" value={reason} onChange={(e) => setReason(e.target.value)} />}
      <span className="dim small">No more instalments are debited. Units you already hold stay invested.</span>
      {error && <Note kind="error">{error}</Note>}
      <div className="form-grid">
        <Button type="submit" loading={busy} disabled={code === 'custom_reason' && !reason.trim()}>Cancel SIP</Button>
        <Button type="button" onClick={() => setOpen(false)} disabled={busy}>Keep it</Button>
      </div>
    </form>
  )
}
