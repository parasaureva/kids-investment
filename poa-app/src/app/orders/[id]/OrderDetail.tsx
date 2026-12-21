'use client'

import Link from 'next/link'
import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, fieldErrors, fmtDateTime, inr, ORDER_LABEL, useBrowserValue, usePolling, useTestLoginCode, type Order } from '@/lib/client'
import { Button, Loading, Note, Screen, SelectField, Spinner, TextField } from '@/components/ui'

// One lumpsum order, start to finish (FinPrim; src/lib/purchases.ts). GET /api/orders/[id] gives `step`:
//   checking   FinPrim is reviewing the order (under_review)              → polls
//   confirm    choose UPI QR/app or UPI ID, OTP to your mobile → POST /confirm (consent + payment + confirm)
//   finishing  consent and payment saved, the confirm didn't go through   → POST /confirm again
//   link       confirmed; waiting for the UPI link                         → polls
//   pay        QR (laptop) / UPI app buttons (phone); sandbox: Simulate    → polls
//   collect    approve the request in the UPI app; sandbox: Simulate       → polls
//   processing paid; the fund house allots units                           → polls
//   done / failed / cancelled
type UpiApp = { description: string; lumpsum_uri_prefix: string }
const POLL: Partial<Record<Order['step'], number>> = { checking: 3000, link: 3000, pay: 4000, collect: 4000, debit: 10000, processing: 30000 }

// Same words as poa_app.consents type order_consent (src/lib/consents.ts); recorded when the OTP is checked.
const CONSENT_TEXT = 'I confirm the mutual fund orders I place with an OTP sent to my registered mobile number, and authorise ' +
  'Cybrilla and its partners to process them and collect the payment from my registered bank account.'

export default function OrderDetail({ id }: { id: string }) {
  const [order, setOrder] = useState<Order | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ order: Order }>(`/api/orders/${id}`).then((d) => setOrder(d.order), (e) => setError(errorText(e)))
  }, [id])

  const every = order ? POLL[order.step] : undefined
  usePolling(async () => {
    const d = await api<{ order: Order }>(`/api/orders/${id}`)
    setOrder(d.order)
    return !POLL[d.order.step]
  }, every ?? 4000, Boolean(every))

  if (!order) return error ? <Screen back="/orders" title="Order"><Note kind="error">{error}</Note></Screen> : <Loading />
  const tag = ORDER_LABEL[order.step]

  return (
    <Screen roomy back="/orders" title="Order">
      <div className="stack" style={{ gap: 4 }}>
        <span className="dim small">{order.fund.fund_house}</span>
        <h1 style={{ fontSize: 22 }}>{order.fund.name}</h1>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 28 }}>{inr(order.amount)}</strong>
          <span className={`badge ${tag.tone}`}>{tag.label}</span>
        </div>
      </div>

      <StepPanel order={order} onChange={setOrder} />

      <dl className="card kv cols">
        <dt>Order no.</dt><dd>{order.old_id ?? '—'}</dd>
        <dt>Placed</dt><dd>{fmtDateTime(order.created_at)}</dd>
        <dt>Type</dt><dd>{order.plan ? <Link className="link" href={`/sips/${order.plan}`}>SIP instalment</Link> : 'One-time (lumpsum)'}</dd>
        <dt>Processing date</dt><dd>{order.scheduled_on ?? '—'}</dd>
        {order.payment && <><dt>Payment</dt><dd>UPI{order.payment.type === 'collect' ? ` · ${order.payment.vpa}` : ''} · {order.payment.status.toLowerCase()}</dd></>}
        {order.pays_from && <><dt>Pays from</dt><dd>{order.pays_from}</dd></>}
      </dl>
      <Link className="btn" href="/orders">All orders</Link>
    </Screen>
  )
}

function StepPanel({ order, onChange }: { order: Order; onChange: (o: Order) => void }) {
  switch (order.step) {
    case 'checking': return (
      <Waiting text="Checking your order with the fund platform. This usually takes under a minute." />
    )
    case 'confirm': return <ConfirmStep order={order} onChange={onChange} />
    case 'finishing': return <FinishStep order={order} onChange={onChange} />
    case 'link': return <Waiting text="Order confirmed. Getting your UPI payment link…" />
    case 'pay': return <PayStep order={order} onChange={onChange} />
    case 'collect': return (
      <div className="stack">
        <Note>We&apos;ve sent a payment request to <strong>{order.payment?.vpa}</strong>. Open your UPI app and approve {inr(order.payment?.amount ?? order.amount, 2)}.</Note>
        <Waiting text="Waiting for the payment…" />
        <Simulate order={order} onChange={onChange} />
      </div>
    )
    case 'due': return <Note>This SIP instalment is waiting to be debited from your UPI Autopay. <Link className="link" href={`/sips/${order.plan}`}>Open the SIP</Link></Note>
    case 'debit': return <Waiting text="Debiting this SIP instalment from your UPI Autopay…" />
    case 'processing': return (
      <Note kind="success">
        Payment received. The fund house will allot your units at the NAV of {order.scheduled_on ?? 'the processing date'}; this page updates when they do.
      </Note>
    )
    case 'done': return (
      <div className="card stack">
        <strong style={{ color: 'var(--positive)' }}>Units allotted</strong>
        <dl className="kv">
          <dt>Units</dt><dd>{order.units ?? '—'}</dd>
          <dt>NAV</dt><dd>{order.nav ? inr(order.nav, 4) : '—'}</dd>
          <dt>Invested</dt><dd>{inr(order.invested ?? order.amount, 2)}</dd>
          <dt>Folio</dt><dd>{order.folio_number ?? '—'}</dd>
          <dt>Traded on</dt><dd>{order.traded_on ?? '—'}</dd>
        </dl>
      </div>
    )
    case 'failed': return (
      <div className="stack">
        <Note kind="error">{order.failure?.message}{order.failure?.code ? ` (${order.failure.code})` : ''} If money was taken, it is refunded to your bank account.</Note>
        <Link className="btn primary" href={`/invest/${order.isin}`}>Place a new order</Link>
      </div>
    )
    case 'cancelled': return <Note>This order was cancelled. No money was taken.</Note>
  }
}

function Waiting({ text, children }: { text: string; children?: React.ReactNode }) {
  return (
    <div className="stack">
      <div className="row" style={{ gap: 10 }}><Spinner /><span className="dim">{text}</span></div>
      {children}
    </div>
  )
}

/** Choose how to pay, get the OTP, confirm: consent → payment → confirm in one request. */
function ConfirmStep({ order, onChange }: { order: Order; onChange: (o: Order) => void }) {
  const testCode = useTestLoginCode()
  const [payType, setPayType] = useState<'uri' | 'collect'>('uri')
  const [vpa, setVpa] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [otp, setOtp] = useState('')
  const [busy, setBusy] = useState<'otp' | 'confirm' | null>(null)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const vpaOk = payType === 'uri' || /^[\w.-]{2,}@[a-zA-Z][a-zA-Z0-9.-]+$/.test(vpa.trim())

  async function sendOtp() {
    setBusy('otp'); setError('')
    try { setSentTo((await api<{ mobile: string }>(`/api/orders/${order.id}/otp`, { method: 'POST', json: {} })).mobile) }
    catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }
  async function confirm(e: React.FormEvent) {
    e.preventDefault()
    setBusy('confirm'); setError(''); setErrors({})
    try {
      const d = await api<{ order: Order }>(`/api/orders/${order.id}/confirm`, {
        json: { otp, pay_with: payType === 'collect' ? { type: 'collect', vpa: vpa.trim() } : { type: 'uri' } },
      })
      onChange(d.order)
    } catch (err) {
      const f = Object.fromEntries(Object.entries(fieldErrors(err)).map(([k, v]) => [k, v[0]]))
      setErrors(f)
      setError(f.pay_with || f.otp ? '' : errorText(err))
    } finally { setBusy(null) }
  }

  return (
    <form className="card stack" onSubmit={confirm}>
      <h2>Confirm and pay</h2>
      <div className="form-grid">
        <SelectField label="Pay with" placeholder={null} value={payType} onChange={(v) => setPayType(v as 'uri' | 'collect')}
          options={[{ value: 'uri', label: 'UPI — scan a QR code or open a UPI app' }, { value: 'collect', label: 'UPI ID — get a request in your UPI app' }]} />
        {payType === 'collect' && (
          <TextField label="Your UPI ID" placeholder="name@bank" value={vpa} error={errors.pay_with} autoCapitalize="none"
            onChange={(e) => setVpa(e.target.value)} hint="Linked to your registered bank account." />
        )}
      </div>
      {!sentTo ? (
        <Button primary type="button" onClick={sendOtp} loading={busy === 'otp'} disabled={!vpaOk}>Send OTP to confirm</Button>
      ) : (
        <>
          <div className="form-grid">
            <TextField label={`OTP sent to ${sentTo}`} inputMode="numeric" autoComplete="one-time-code" value={otp} error={errors.otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              hint={testCode ? `Test mode: the OTP is ${testCode}.` : undefined} />
          </div>
          <p className="dim small">{CONSENT_TEXT}</p>
          <Button primary type="submit" loading={busy === 'confirm'} disabled={otp.length !== 6 || !vpaOk}>Confirm order of {inr(order.amount)}</Button>
          <button type="button" className="link small" onClick={sendOtp} disabled={busy !== null}>Send the OTP again</button>
        </>
      )}
      {error && <Note kind="error">{error}</Note>}
      <CancelButton order={order} onChange={onChange} />
    </form>
  )
}

/** Consent and payment are saved but the confirm call failed part-way: finish it (no new OTP needed). */
function FinishStep({ order, onChange }: { order: Order; onChange: (o: Order) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function finish() {
    setBusy(true); setError('')
    try { onChange((await api<{ order: Order }>(`/api/orders/${order.id}/confirm`, { json: { pay_with: { type: 'uri' } } })).order) }
    catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="stack">
      <Note kind="warning">Your confirmation and payment are saved, but the order wasn&apos;t sent yet.</Note>
      {error && <Note kind="error">{error}</Note>}
      <Button primary onClick={finish} loading={busy}>Finish placing the order</Button>
    </div>
  )
}

/** The UPI link: a QR on laptops, UPI app buttons on phones (ref_upi_app gives each app's link prefix). */
function PayStep({ order, onChange }: { order: Order; onChange: (o: Order) => void }) {
  const [qr, setQr] = useState('')
  const [apps, setApps] = useState<UpiApp[]>([])
  const isPhone = useBrowserValue(() => (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'yes' : 'no')) === 'yes'
  const uri = order.payment?.uri ?? ''
  useEffect(() => { if (uri) QRCode.toDataURL(uri, { margin: 1, width: 220 }).then(setQr, () => setQr('')) }, [uri])
  useEffect(() => { api<{ rows: UpiApp[] }>('/api/reference/ref_upi_app').then((d) => setApps(d.rows), () => {}) }, [])

  return (
    <div className="stack">
      <div className="split">
        <div className="stack">
          <h2>Pay {inr(order.payment?.amount ?? order.amount, 2)}</h2>
          <p className="dim">
            {isPhone ? 'Pick your UPI app.' : 'Scan the QR code with any UPI app on your phone.'} Pay only from {order.pays_from ?? 'your registered bank account'};
            payments from another account are refunded. The request will show &ldquo;Cybrilla&rdquo;, who processes mutual fund payments for us.
          </p>
          {isPhone && apps.map((a) => (
            <a key={a.description} className="btn" href={uri.replace(/^upi:\/\/pay\?/, a.lumpsum_uri_prefix)}>Pay with {a.description}</a>
          ))}
          <Waiting text="Waiting for the payment…" />
        </div>
        {!isPhone && qr && (
          <div className="qr-box">
            {/* eslint-disable-next-line @next/next/no-img-element -- data: URL made in the browser */}
            <img src={qr} width={220} height={220} alt="UPI QR code for this payment" />
          </div>
        )}
      </div>
      <Simulate order={order} onChange={onChange} />
    </div>
  )
}

/** Sandbox only: the UPI link points at a real payee, so don't pay it; mark the payment instead. */
function Simulate({ order, onChange }: { order: Order; onChange: (o: Order) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  if (!order.sandbox) return null
  async function run(status: 'SUCCESS' | 'FAILED') {
    setBusy(status); setError('')
    try { onChange((await api<{ order: Order }>(`/api/orders/${order.id}/simulate`, { json: { status } })).order) }
    catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }
  return (
    <div className="card stack">
      <strong>Sandbox</strong>
      <span className="dim small">Don&apos;t pay this link: it moves real money. Simulate the bank&apos;s answer instead. Amounts ending in 0 then succeed at the fund house; ending in 1 fail.</span>
      <div className="form-grid">
        <Button primary onClick={() => run('SUCCESS')} loading={busy === 'SUCCESS'} disabled={busy !== null}>Simulate payment success</Button>
        <Button onClick={() => run('FAILED')} loading={busy === 'FAILED'} disabled={busy !== null}>Simulate payment failure</Button>
      </div>
      {error && <Note kind="error">{error}</Note>}
    </div>
  )
}

function CancelButton({ order, onChange }: { order: Order; onChange: (o: Order) => void }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function cancel() {
    setBusy(true); setError('')
    try { onChange((await api<{ order: Order }>(`/api/orders/${order.id}/cancel`, { json: {} })).order); router.refresh() }
    catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <button type="button" className="link small" onClick={cancel} disabled={busy}>{busy ? 'Cancelling…' : 'Cancel this order'}</button>
      {error && <Note kind="error">{error}</Note>}
    </>
  )
}
