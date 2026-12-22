'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, inr, onboardingPath, useMe, type FundCard } from '@/lib/client'
import { Button, Loading, Note, Screen } from '@/components/ui'

type Threshold = {
  type: string; frequency?: string
  amount_min?: number | null; amount_max?: number | null; amount_multiples?: number | null
  additional_amount_min?: number | null; additional_amount_max?: number | null
  units_min?: number | null; installments_min?: number | null; dates?: number[] | null
}
type Fund = FundCard & {
  scheme_name: string | null
  idcw_option: string | null
  thresholds: Threshold[]
  purchasable: boolean
  not_purchasable_reason: string | null
}

const NO_MAX = 999_999_999
const LABEL: Record<string, string> = {
  lumpsum: 'One-time investment', sip: 'SIP', withdrawal: 'Redemption', instant_withdrawal: 'Instant redemption', swp: 'SWP', switch_in: 'Switch in',
  switch_out: 'Switch out', stp_in: 'STP in', stp_out: 'STP out',
}
const ORDER = Object.keys(LABEL)
const words = (s?: string | null) => (s ? s.replace(/_/g, ' ') : '')
const money = (n?: number | null) => (n === null || n === undefined ? '—' : inr(n, n % 1 ? 2 : 0))
/** Every date 1–28 (FinPrim's usual list) reads as "All dates (1–28)"; any other list is shown as is. */
const allDates = (d: number[]) => d.length === 28 && [...d].sort((a, b) => a - b).every((x, i) => x === i + 1)

/** One threshold as a sentence: "Min ₹5,000 · additional ₹1,000 · multiples of ₹1". */
function rule(t: Threshold) {
  const parts = [`Min ${money(t.amount_min)}`]
  if (t.additional_amount_min) parts.push(`additional ${money(t.additional_amount_min)}`)
  if (t.additional_amount_max && t.additional_amount_max < NO_MAX) parts.push(`additional max ${money(t.additional_amount_max)}`)
  if (t.amount_max && t.amount_max < NO_MAX) parts.push(`max ${money(t.amount_max)}`)
  if (t.amount_multiples && t.amount_multiples > 1) parts.push(`multiples of ${money(t.amount_multiples)}`)
  if (t.units_min) parts.push(`or ${t.units_min} units`)
  if (t.installments_min) parts.push(`at least ${t.installments_min} instalments`)
  if (t.dates?.length) parts.push(allDates(t.dates) ? 'All dates (1–28)' : `dates ${[...t.dates].sort((a, b) => a - b).join(', ')}`)
  return parts.join(' · ')
}

// Fund page: FinPrim's Fund Scheme V2 data for this ISIN (poa_references.fp_funds, GET /api/funds/[isin]).
// "Invest" checks the onboarding stage: not READY → KYC flow; READY → /invest/[isin].
export default function FundDetail({ isin }: { isin: string }) {
  const router = useRouter()
  const { me, loading: meLoading } = useMe({ required: false })
  const [fund, setFund] = useState<Fund | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ fund: Fund }>(`/api/funds/${isin}`).then((d) => setFund(d.fund)).catch((e) => setError(errorText(e)))
  }, [isin])

  function invest(mode: 'once' | 'sip' = 'once') {
    if (meLoading) return // still finding out who is logged in; don't send a signed-in user to /login
    if (!me) return router.push('/login')
    if (!me.can_invest) return router.push(onboardingPath(me))
    router.push(mode === 'sip' ? `/invest/${isin}?mode=sip` : `/invest/${isin}`)
  }

  if (error) return <Screen back="/funds" nav wide><Note kind="error">{error}</Note></Screen>
  if (!fund) return <Loading />
  const rows = [...fund.thresholds].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))

  return (
    <Screen back="/funds" title={fund.fund_house ?? undefined} wide nav>
      <div className="split">
        <div className="stack" style={{ gap: 16 }}>
          <div className="stack">
            <h2>{fund.name}</h2>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span className="badge">{fund.plan}</span>
              <span className="badge">{fund.option}{fund.idcw_option ? ` · ${words(fund.idcw_option)}` : ''}</span>
              <span className={`badge${fund.active ? '' : ' warning'}`}>{fund.active ? 'Active on FinPrim' : 'Not active on FinPrim'}</span>
            </div>
          </div>
          <dl className="card kv">
            <dt>Fund house</dt><dd>{fund.fund_house ?? '—'}</dd>
            <dt>Plan</dt><dd>{fund.plan}</dd>
            <dt>Option</dt><dd>{fund.option}{fund.idcw_option ? ` (${words(fund.idcw_option)})` : ''}</dd>
            <dt>ISIN</dt><dd>{fund.isin}</dd>
          </dl>
          <div className="card stack" style={{ gap: 10 }}>
            <strong>Limits on FinPrim</strong>
            {rows.length === 0 && <p className="dim small">FinPrim lists no limits for this fund.</p>}
            {rows.map((t, i) => (
              <div key={`${t.type}-${t.frequency ?? ''}-${i}`} className="stack" style={{ gap: 2 }}>
                <span>{LABEL[t.type] ?? words(t.type)}{t.frequency ? <span className="dim small"> · {words(t.frequency)}</span> : null}</span>
                <span className="dim small">{rule(t)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="stack" style={{ gap: 16 }}>
          <dl className="card kv">
            <dt>Min. first investment</dt><dd>{fund.lumpsum ? money(fund.min_investment) : 'Not allowed'}</dd>
            <dt>Min. additional</dt><dd>{fund.lumpsum ? money(fund.min_additional) : '—'}</dd>
            {fund.max_investment ? <><dt>Max. per order</dt><dd>{money(fund.max_investment)}</dd></> : null}
            <dt>SIP</dt><dd>{fund.sip ? 'Available' : 'Not available'}</dd>
          </dl>
          {!fund.purchasable && <Note kind="warning">{fund.not_purchasable_reason ?? 'This fund isn’t open for purchase right now.'}</Note>}
          {me && !me.can_invest && <Note>Complete KYC to unlock investing.</Note>}
          <Button primary onClick={() => invest()} disabled={!fund.purchasable}>
            {!me ? 'Log in to invest' : me.can_invest ? 'Invest' : 'Complete KYC to invest'}
          </Button>
          {fund.sip && fund.active && me?.can_invest && <Button onClick={() => invest('sip')}>Start SIP</Button>}
        </div>
      </div>
    </Screen>
  )
}
