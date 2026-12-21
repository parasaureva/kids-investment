'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, errorText, FREQUENCY_LABEL, inr, SIP_LABEL, type Sip } from '@/lib/client'
import { Loading, Note, Screen } from '@/components/ui'

// The user's SIPs (GET /api/sips; poa_app.fp_purchase_plans), newest first.
export default function Sips() {
  const [sips, setSips] = useState<Sip[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api<{ sips: Sip[] }>('/api/sips').then((d) => setSips(d.sips), (e) => setError(errorText(e))) }, [])

  if (!sips) return error ? <Screen nav title="SIPs"><Note kind="error">{error}</Note></Screen> : <Loading />
  return (
    <Screen nav wide title="SIPs" right={<Link className="link small" href="/mandates">UPI Autopay</Link>}>
      {sips.length === 0 && (
        <Note>No SIPs yet. Open a fund and choose <strong>Start SIP</strong>. <Link className="link" href="/funds">Browse funds</Link></Note>
      )}
      <div className="stack">
        {sips.map((s) => {
          const tag = SIP_LABEL[s.step]
          return (
            <Link key={s.id} href={`/sips/${s.id}`} className="card stack" style={{ gap: 4 }}>
              <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
                <strong>{s.fund.name}</strong>
                <span className={`badge ${tag.tone}`}>{tag.label}</span>
              </div>
              <span className="dim small">
                {inr(s.amount)} · {s.frequency === 'monthly' ? `monthly on day ${s.installment_day}` : (FREQUENCY_LABEL[s.frequency] ?? s.frequency).toLowerCase()}
                {' · '}{s.number_of_installments} instalments{s.next_installment_date && s.step === 'active' ? ` · next ${s.next_installment_date}` : ''}
              </span>
            </Link>
          )
        })}
      </div>
    </Screen>
  )
}
