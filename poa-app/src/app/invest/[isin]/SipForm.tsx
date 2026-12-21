'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { amountProblem } from '@/lib/amount'
import { api, errorText, fieldErrors, FREQUENCY_LABEL, inr, type FundCard, type Mandate, type Sip } from '@/lib/client'
import { Button, ChoiceChips, Loading, Note, Screen, SelectField, TextField } from '@/components/ui'
import ModeToggle from './ModeToggle'

type Option = { frequency: string; min: number | null; max: number | null; multiple: number | null; installments_min: number; dates: number[] }
type Limits = { availability: { available: boolean; reason: string | null }; options: Option[]; mandates: Mandate[]; mandate_max: number; sandbox: boolean }

// SIP: frequency, amount, day, instalments, UPI Autopay mandate → POST /api/sips → the SIP page (OTP consent there).
// Limits per frequency are FinPrim's sip thresholds (GET /api/sips/limits/[isin]). No approved mandate yet →
// /mandates/new, which comes back here with the amount filled in.
export default function SipForm({ isin, fund, initialAmount }: { isin: string; fund: FundCard; initialAmount: string }) {
  const router = useRouter()
  const [limits, setLimits] = useState<Limits | null>(null)
  const [frequency, setFrequency] = useState('monthly')
  const [amount, setAmount] = useState(initialAmount)
  const [day, setDay] = useState(String(Math.min(28, new Date().getDate())))
  const [count, setCount] = useState('12')
  const [mandate, setMandate] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<Limits>(`/api/sips/limits/${isin}`).then((l) => {
      setLimits(l)
      if (l.options.length && !l.options.some((o) => o.frequency === 'monthly')) setFrequency(l.options[0].frequency)
      if (l.mandates[0]) setMandate(String(l.mandates[0].id))
    }, (e) => setError(errorText(e)))
  }, [isin])

  if (!limits) return error ? <Screen back={`/funds/${isin}`} title="Start a SIP"><Note kind="error">{error}</Note></Screen> : <Loading />

  const opt = limits.options.find((o) => o.frequency === frequency)
  const value = Number(amount)
  const amountErr = !amount ? 'Enter an amount' : opt ? amountProblem(value, { min: opt.min, max: opt.max, multiple: opt.multiple, first_purchase: true }) : null
  const countErr = !Number.isInteger(Number(count)) || Number(count) < (opt?.installments_min ?? 1) ? `At least ${opt?.installments_min ?? 1} instalments` : null
  const chosen = limits.mandates.find((m) => String(m.id) === mandate)
  const mandateErr = !chosen ? 'Set up UPI Autopay first' : value > chosen.limit ? `This mandate allows up to ${inr(chosen.limit)} per debit` : null
  const back = encodeURIComponent(`/invest/${isin}?mode=sip&amount=${amount || ''}`)
  const newMandate = `/mandates/new?amount=${value || ''}&next=${back}`

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const shown: Record<string, string> = {}
    if (amountErr) shown.amount = amountErr
    if (countErr) shown.number_of_installments = countErr
    if (mandateErr) shown.mandate_id = mandateErr
    setErrors(shown)
    if (Object.keys(shown).length) return
    setBusy(true); setError('')
    try {
      const d = await api<{ sip: Sip }>('/api/sips', {
        json: {
          isin, frequency, amount: value, number_of_installments: Number(count), mandate_id: Number(mandate),
          installment_day: frequency === 'monthly' ? Number(day) : null,
        },
      })
      router.push(`/sips/${d.sip.id}`)
    } catch (err) {
      setErrors(Object.fromEntries(Object.entries(fieldErrors(err)).map(([k, v]) => [k, v[0]])))
      setError(Object.keys(fieldErrors(err)).length ? '' : errorText(err))
      setBusy(false)
    }
  }

  return (
    <Screen back={`/funds/${isin}`} title="Invest">
      <form className="stack" onSubmit={submit} style={{ flex: 1 }}>
        <ModeToggle isin={isin} mode="sip" />
        <div className="stack" style={{ gap: 4 }}>
          <span className="dim small">{fund.fund_house}</span>
          <h2>{fund.name}</h2>
        </div>

        {!limits.availability.available ? <Note kind="warning">{limits.availability.reason}</Note> : (
          <>
            <ChoiceChips label="How often" value={frequency} onChange={setFrequency} wrap
              options={limits.options.map((o) => ({ value: o.frequency, label: FREQUENCY_LABEL[o.frequency] ?? o.frequency }))} />
            <div className="field">
              <label htmlFor="sip-amount">Amount each time</label>
              <div className="prefix-input amount-input">
                <span>₹</span>
                <input id="sip-amount" className="input" inputMode="numeric" autoComplete="off" placeholder={opt?.min ? String(opt.min) : '500'}
                  value={amount} aria-invalid={Boolean(errors.amount)} onChange={(e) => setAmount(e.target.value.replace(/\D/g, '').slice(0, 7))} />
              </div>
              {errors.amount ? <span className="error">{errors.amount}</span>
                : <span className="dim small">{opt?.min ? `Min ${inr(opt.min)}` : ''}{opt?.max ? ` · Max ${inr(opt.max)}` : ''}</span>}
            </div>
            <div className="form-grid">
              {frequency === 'monthly' && (
                <SelectField label="Day of the month" placeholder={null} value={day} onChange={setDay} error={errors.installment_day}
                  options={(opt?.dates.length ? opt.dates : Array.from({ length: 28 }, (_, i) => i + 1)).map((d) => ({ value: String(d), label: String(d) }))} />
              )}
              <TextField label="Number of instalments" inputMode="numeric" value={count} error={errors.number_of_installments}
                onChange={(e) => setCount(e.target.value.replace(/\D/g, '').slice(0, 4))} hint={`At least ${opt?.installments_min ?? 1}`} />
            </div>

            <div className="stack" style={{ gap: 6 }}>
              {limits.mandates.length ? (
                <SelectField label="Pay from (UPI Autopay)" placeholder={null} value={mandate} onChange={setMandate} error={errors.mandate_id}
                  options={limits.mandates.map((m) => ({ value: String(m.id), label: `${m.bank ?? 'Bank'} · up to ${inr(m.limit)} per debit · ${m.umrn ?? `#${m.id}`}` }))} />
              ) : (
                <Note>A SIP is paid automatically by UPI Autopay. Set it up once for your bank account; it takes a minute.</Note>
              )}
              <Link className="link small" href={newMandate}>{limits.mandates.length ? 'Set up another UPI Autopay' : 'Set up UPI Autopay'}</Link>
            </div>

            {!amountErr && !countErr && (
              <p className="dim small">
                {inr(value)} {frequency === 'monthly' ? `on day ${day} of every month` : (FREQUENCY_LABEL[frequency] ?? frequency).toLowerCase()} for {count} instalments
                ({inr(value * Number(count))} in all), debited from your bank account by UPI Autopay.
              </p>
            )}
          </>
        )}
        {error && <Note kind="error">{error}</Note>}
        <div className="spacer" />
        <Button primary type="submit" loading={busy} disabled={!limits.availability.available || !limits.mandates.length}>
          {amountErr ? 'Start SIP' : `Start SIP of ${inr(value)}`}
        </Button>
      </form>
    </Screen>
  )
}
