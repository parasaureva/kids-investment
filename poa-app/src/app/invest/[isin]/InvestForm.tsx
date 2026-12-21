'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { amountProblem, type AmountLimits } from '@/lib/amount'
import { api, errorText, fieldErrors, inr, onboardingPath, useMe, type FundCard, type Order } from '@/lib/client'
import { Button, Loading, Note, Screen } from '@/components/ui'
import ModeToggle from './ModeToggle'
import SipForm from './SipForm'

type Fund = FundCard & { rules: { cutoff_time: string | null } | null }
type Bank = { bank_name: string | null; account_number: string }
type Setup = { availability: { available: boolean; reason: string | null }; limits: AmountLimits | null; bank_account: Bank | null }

// Invest (lumpsum): amount → POST /api/orders (FinPrim purchase) → the order page, which takes the consent OTP and payment.
// Whether the fund can be bought and its limits come from FinPrim (GET /api/orders/limits/[isin]).
export default function InvestForm({ isin, mode = 'once', initialAmount = '' }: { isin: string; mode?: 'once' | 'sip'; initialAmount?: string }) {
  const router = useRouter()
  const { me } = useMe()
  const [fund, setFund] = useState<Fund | null>(null)
  const [setup, setSetup] = useState<Setup | null>(null)
  const [amount, setAmount] = useState('')
  const [touched, setTouched] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (me && !me.can_invest) router.replace(onboardingPath(me)) }, [me, router])
  useEffect(() => {
    Promise.all([api<{ fund: Fund }>(`/api/funds/${isin}`), api<Setup>(`/api/orders/limits/${isin}`)])
      .then(([f, s]) => { setFund(f.fund); setSetup(s) })
      .catch((e) => setError(errorText(e)))
  }, [isin])

  if (mode === 'sip' && fund && me) return <SipForm isin={isin} fund={fund} initialAmount={initialAmount} />
  if (error && !fund) return <Screen back={`/funds/${isin}`} title="Invest"><Note kind="error">{error}</Note></Screen>
  if (!me || !fund || !setup) return <Loading />

  const l: AmountLimits = setup.limits ?? { min: null, max: null, multiple: null, first_purchase: true }
  const value = Number(amount)
  const problem = amount ? amountProblem(value, l) : 'Enter an amount'
  const quick = [...new Set([l.min, 1000, 5000, 10000, 25000].filter((v): v is number => Boolean(v) && v! >= (l.min ?? 0) && (!l.max || v! <= l.max)))]
    .sort((a, b) => a - b).slice(0, 4)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (problem) return
    setBusy(true)
    setError('')
    try {
      const d = await api<{ order: Order }>('/api/orders', { json: { isin, amount: value } })
      router.push(`/orders/${d.order.id}`)
    } catch (err) {
      setError(fieldErrors(err).amount?.[0] ?? errorText(err))
      setBusy(false)
    }
  }

  return (
    <Screen back={`/funds/${isin}`} title="Invest">
      <form className="stack" onSubmit={submit} style={{ flex: 1 }}>
        <ModeToggle isin={isin} mode="once" />
        <div className="stack" style={{ gap: 4 }}>
          <span className="dim small">{fund.fund_house}</span>
          <h2>{fund.name}</h2>
        </div>

        <div className="field">
          <label htmlFor="amount">One-time amount</label>
          <div className="prefix-input amount-input">
            <span>₹</span>
            <input id="amount" className="input" inputMode="numeric" autoComplete="off" placeholder={l.min ? String(l.min) : '5000'} value={amount}
              aria-invalid={touched && Boolean(problem)}
              onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').slice(0, 9))} onBlur={() => setTouched(true)} />
          </div>
          {touched && problem ? <span className="error">{problem}</span>
            : <span className="dim small">
              {l.min ? `Min ${inr(l.min)}${l.first_purchase ? '' : ' (additional purchase)'}` : ''}{l.max ? ` · Max ${inr(l.max)}` : ''}
            </span>}
          <div className="chips wrap">
            {quick.map((v) => (
              <button type="button" key={v} className={`chip${value === v ? ' on' : ''}`} onClick={() => { setAmount(String(v)); setTouched(true) }}>
                {inr(v)}
              </button>
            ))}
          </div>
        </div>

        {setup.bank_account && (
          <p className="dim small">
            You&apos;ll pay by UPI from {setup.bank_account.bank_name ?? 'your bank'} {setup.bank_account.account_number}. Payments must come from this account.
          </p>
        )}

        <Note>
          Units are allotted at the NAV of the day your money reaches the fund house
          {fund.rules?.cutoff_time ? ` (if it arrives before ${fund.rules.cutoff_time.slice(0, 5)} on a working day)` : ''}.
        </Note>
        {!setup.availability.available && <Note kind="warning">{setup.availability.reason}</Note>}
        {error && <Note kind="error">{error}</Note>}
        <div className="spacer" />
        <Button primary type="submit" loading={busy} disabled={!setup.availability.available}>
          {problem ? 'Place order' : `Place order for ${inr(value)}`}
        </Button>
      </form>
    </Screen>
  )
}
