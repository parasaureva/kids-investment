'use client'

import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, fieldErrors, inr, useBrowserValue, usePolling, type Mandate } from '@/lib/client'
import { Button, Note, Screen, Spinner, TextField } from '@/components/ui'

const MAX = 100_000
/** A limit a little above the SIP amount, rounded up, so a later increase still fits (₹2,300 → ₹5,000). */
const suggest = (amount: number) => Math.min(MAX, [1000, 2000, 5000, 10000, 25000, 50000, 100000].find((x) => x >= amount * 2) ?? MAX)

// Set up UPI Autopay: limit → POST /api/mandates → POST /api/mandates/[id]/authorize (approval link) → the investor
// approves in a UPI app (sandbox: Approve / Reject buttons) → APPROVED → back to `next`.
export default function NewMandate({ amount, next, resumeId }: { amount: number; next: string; resumeId: number | null }) {
  const router = useRouter()
  const [limit, setLimit] = useState(String(suggest(amount || 1000)))
  const [mandate, setMandate] = useState<Mandate | null>(null)
  const [url, setUrl] = useState('')
  const [qr, setQr] = useState('')
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const isPhone = useBrowserValue(() => (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? 'yes' : 'no')) === 'yes'

  useEffect(() => {
    if (resumeId) api<{ mandate: Mandate }>(`/api/mandates/${resumeId}`).then((d) => setMandate(d.mandate), (e) => setError(errorText(e)))
  }, [resumeId])
  useEffect(() => { if (url) QRCode.toDataURL(url, { margin: 1, width: 220 }).then(setQr, () => setQr('')) }, [url])
  useEffect(() => { if (mandate?.status === 'APPROVED') { const t = setTimeout(() => router.push(next), 1500); return () => clearTimeout(t) } }, [mandate?.status, next, router])

  usePolling(async () => {
    if (!mandate) return true
    const d = await api<{ mandate: Mandate }>(`/api/mandates/${mandate.id}`)
    setMandate(d.mandate)
    return d.mandate.status !== 'CREATED'
  }, 4000, Boolean(mandate && url && mandate.status === 'CREATED'))

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setBusy('create'); setError(''); setFieldError('')
    try {
      const d = await api<{ mandate: Mandate }>('/api/mandates', { json: { limit: Number(limit) } })
      setMandate(d.mandate)
      await authorize(d.mandate.id)
    } catch (err) {
      setFieldError(fieldErrors(err).limit?.[0] ?? '')
      if (!fieldErrors(err).limit) setError(errorText(err))
    } finally { setBusy(null) }
  }
  async function authorize(id: number) {
    setBusy('auth'); setError('')
    try { const d = await api<{ url: string; mandate: Mandate }>(`/api/mandates/${id}/authorize`, { json: {} }); setUrl(d.url); setMandate(d.mandate) }
    catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }
  async function simulate(status: 'APPROVED' | 'REJECTED') {
    if (!mandate) return
    setBusy(status); setError('')
    try { setMandate((await api<{ mandate: Mandate }>(`/api/mandates/${mandate.id}/simulate`, { json: { status } })).mandate) }
    catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }

  return (
    <Screen back={next} title="Set up UPI Autopay">
      {!mandate ? (
        <form className="stack" onSubmit={create} style={{ flex: 1 }}>
          <p className="dim">Approve once in your UPI app; your SIP instalments are then debited automatically. Nothing is debited now.</p>
          <TextField label="Most it can debit at a time (₹)" inputMode="numeric" value={limit} error={fieldError}
            onChange={(e) => setLimit(e.target.value.replace(/\D/g, '').slice(0, 6))}
            hint={`Up to ${inr(MAX)}. Choose at least your SIP amount${amount ? ` (${inr(amount)})` : ''}.`} />
          {error && <Note kind="error">{error}</Note>}
          <div className="spacer" />
          <Button primary type="submit" loading={busy !== null} disabled={!Number(limit) || Number(limit) > MAX}>Continue</Button>
        </form>
      ) : mandate.status === 'APPROVED' ? (
        <Note kind="success">UPI Autopay is set up: up to {inr(mandate.limit)} per debit{mandate.umrn ? ` (UMRN ${mandate.umrn})` : ''}. Taking you back…</Note>
      ) : mandate.status === 'CREATED' ? (
        <div className="stack">
          <h2>Approve {inr(mandate.limit)} UPI Autopay</h2>
          <p className="dim">From {mandate.bank ?? 'your registered bank account'}. The request shows &ldquo;Cybrilla&rdquo;, who collects mutual fund payments for us.</p>
          {!url ? <Button primary onClick={() => authorize(mandate.id)} loading={busy === 'auth'}>Get the approval link</Button> : (
            <div className="split">
              <div className="stack">
                <a className="btn primary" href={url} target="_blank" rel="noreferrer">{isPhone ? 'Approve in your UPI app' : 'Open the approval page'}</a>
                <div className="row" style={{ gap: 10 }}><Spinner /><span className="dim">Waiting for your approval…</span></div>
              </div>
              {!isPhone && qr && (
                <div className="qr-box">
                  {/* eslint-disable-next-line @next/next/no-img-element -- data: URL made in the browser */}
                  <img src={qr} width={220} height={220} alt="QR code for the UPI Autopay approval page" />
                </div>
              )}
            </div>
          )}
          {mandate.sandbox && (
            <div className="card stack">
              <strong>Sandbox</strong>
              <span className="dim small">Don&apos;t approve the real link. Simulate the UPI app&apos;s answer instead.</span>
              <div className="form-grid">
                <Button primary onClick={() => simulate('APPROVED')} loading={busy === 'APPROVED'} disabled={busy !== null}>Approve (sandbox)</Button>
                <Button onClick={() => simulate('REJECTED')} loading={busy === 'REJECTED'} disabled={busy !== null}>Reject (sandbox)</Button>
              </div>
            </div>
          )}
          {error && <Note kind="error">{error}</Note>}
        </div>
      ) : (
        <div className="stack">
          <Note kind="error">This UPI Autopay was {mandate.status.toLowerCase()}{mandate.rejected_reason ? `: ${mandate.rejected_reason}` : '.'}</Note>
          <Button primary onClick={() => { setMandate(null); setUrl('') }}>Try again</Button>
        </div>
      )}
    </Screen>
  )
}
