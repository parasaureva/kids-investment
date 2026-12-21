'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, errorText, fmtDateTime, inr, type Mandate } from '@/lib/client'
import { Button, Loading, Note, Screen } from '@/components/ui'

export const MANDATE_TONE: Record<string, string> = { APPROVED: 'positive', REJECTED: 'danger', CANCELLED: '', CREATED: 'warning' }

// The user's UPI Autopay mandates (GET /api/mandates; poa_app.fp_mandates). SIPs pay from an APPROVED one.
export default function Mandates() {
  const [list, setList] = useState<Mandate[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<number | null>(null)

  const load = () => api<{ mandates: Mandate[] }>('/api/mandates').then((d) => setList(d.mandates), (e) => setError(errorText(e)))
  useEffect(() => { load() }, [])

  async function cancel(id: number) {
    setBusy(id); setError('')
    try { await api(`/api/mandates/${id}/cancel`, { json: {} }); await load() } catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }

  if (!list) return error ? <Screen nav back="/sips" title="UPI Autopay"><Note kind="error">{error}</Note></Screen> : <Loading />
  return (
    <Screen nav wide back="/sips" title="UPI Autopay">
      <p className="dim">Your SIPs are paid by UPI Autopay mandates: you approve one once in your UPI app, then each instalment is debited automatically, up to its limit.</p>
      {error && <Note kind="error">{error}</Note>}
      {list.length === 0 && <Note>No UPI Autopay set up yet.</Note>}
      <div className="stack">
        {list.map((m) => (
          <div key={m.id} className="card row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div className="stack" style={{ gap: 2 }}>
              <strong>Up to {inr(m.limit)} per debit</strong>
              <span className="dim small">{m.bank ?? 'Bank account'} · {m.umrn ? `UMRN ${m.umrn}` : `Mandate #${m.id}`} · set up {fmtDateTime(m.created_at)}</span>
              {m.rejected_reason && <span className="error small">{m.rejected_reason}</span>}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <span className={`badge ${MANDATE_TONE[m.status] ?? ''}`}>{m.status.toLowerCase()}</span>
              {m.status === 'CREATED' && <Link className="btn" href={`/mandates/new?id=${m.id}`}>Approve</Link>}
              {m.status === 'APPROVED' && <Button onClick={() => cancel(m.id)} loading={busy === m.id}>Cancel</Button>}
            </div>
          </div>
        ))}
      </div>
      <Link className="btn primary" href="/mandates/new">Set up UPI Autopay</Link>
    </Screen>
  )
}
