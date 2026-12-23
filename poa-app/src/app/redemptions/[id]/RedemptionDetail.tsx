'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, errorText, fmtDateTime, inr, REDEMPTION_LABEL, redemptionAsk, usePolling, type Redemption } from '@/lib/client'
import { Loading, Note, Screen, Spinner } from '@/components/ui'
import OtpConfirm from '@/components/OtpConfirm'

// One redemption (src/lib/redemptions.ts). GET /api/redemptions/[id] gives `step`:
//   checking    FinPrim is reviewing it                                   → polls
//   confirm     OTP to your mobile → POST /confirm
//   processing  with the fund house                                       → polls
//   due         an SWP instalment FinPrim hasn't sent yet
//   done / failed / cancelled
const POLL: Partial<Record<Redemption['step'], number>> = { checking: 3000, processing: 30000 }

export default function RedemptionDetail({ id }: { id: string }) {
  const [r, setR] = useState<Redemption | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api<{ redemption: Redemption }>(`/api/redemptions/${id}`).then((d) => setR(d.redemption), (e) => setError(errorText(e))) }, [id])
  const every = r ? POLL[r.step] : undefined
  usePolling(async () => {
    const d = await api<{ redemption: Redemption }>(`/api/redemptions/${id}`)
    setR(d.redemption)
    return !POLL[d.redemption.step]
  }, every ?? 4000, Boolean(every))

  if (!r) return error ? <Screen back="/holdings" title="Redemption"><Note kind="error">{error}</Note></Screen> : <Loading />
  const tag = REDEMPTION_LABEL[r.step]
  return (
    <Screen roomy back={r.swp_id ? `/swps/${r.swp_id}` : '/holdings'} title={r.swp_id ? 'SWP payout' : 'Redemption'}>
      <div className="stack" style={{ gap: 4 }}>
        <span className="dim small">{r.fund.fund_house}</span>
        <h1 style={{ fontSize: 22 }}>{r.fund.name}</h1>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 28 }}>{r.redeemed_amount !== null ? inr(r.redeemed_amount, 2) : redemptionAsk(r)}</strong>
          <span className={`badge ${tag.tone}`}>{tag.label}</span>
        </div>
      </div>

      <StepPanel r={r} onChange={setR} />

      <dl className="card kv cols">
        <dt>Asked for</dt><dd>{redemptionAsk(r)}</dd>
        <dt>Folio</dt><dd>{r.folio_number ?? '—'}</dd>
        {r.redeemed_units !== null && <><dt>Units sold</dt><dd>{r.redeemed_units}</dd></>}
        {r.nav !== null && <><dt>NAV</dt><dd>{inr(r.nav, 4)}</dd></>}
        {r.traded_on && <><dt>Traded on</dt><dd>{r.traded_on}</dd></>}
        {r.pays_to && <><dt>Pays to</dt><dd>{r.pays_to}</dd></>}
        {r.scheduled_on && <><dt>Processing date</dt><dd>{r.scheduled_on}</dd></>}
        <dt>Placed</dt><dd>{fmtDateTime(r.created_at)}</dd>
        <dt>Order no.</dt><dd>{r.old_id ?? '—'}</dd>
      </dl>
      <Link className="btn" href="/holdings">Holdings</Link>
    </Screen>
  )
}

function StepPanel({ r, onChange }: { r: Redemption; onChange: (r: Redemption) => void }) {
  switch (r.step) {
    case 'checking': return (
      <div className="row" style={{ gap: 10 }}><Spinner /><span className="dim">Checking your redemption with the fund platform. This usually takes under a minute.</span></div>
    )
    case 'confirm': return (
      <OtpConfirm<{ redemption: Redemption }> path={`/api/redemptions/${r.id}`} title="Confirm your redemption" button="Confirm redemption" onDone={(d) => onChange(d.redemption)}>
        {redemptionAsk(r)} from folio {r.folio_number}{r.pays_to ? `, paid into ${r.pays_to}` : ''}. Changed your mind? Don&apos;t confirm it: it expires by itself and nothing is sold.
      </OtpConfirm>
    )
    case 'due': return <Note>This payout is scheduled{r.scheduled_on ? ` for ${r.scheduled_on}` : ''}. You don&apos;t need to do anything.</Note>
    case 'processing': return (
      <Note>Confirmed, and with the fund house. The money usually reaches your bank in 1 working day for debt funds, 2 for equity and hybrid, and 5 to 6 for overseas funds of funds.</Note>
    )
    case 'done': return <Note kind="success">Redeemed. The fund house pays the money into {r.pays_to ?? 'your registered bank account'}.</Note>
    case 'failed': return (
      <div className="stack">
        <Note kind="error">{r.failure?.message}{r.failure?.code ? ` (${r.failure.code})` : ''}</Note>
        {!r.swp_id && <Link className="btn primary" href={`/redeem/${r.isin}?folio=${encodeURIComponent(r.folio_number ?? '')}`}>Try again</Link>}
      </div>
    )
    case 'cancelled': return <Note>This {r.swp_id ? 'payout was skipped or cancelled' : 'redemption was cancelled'}. No units were sold.</Note>
  }
}
