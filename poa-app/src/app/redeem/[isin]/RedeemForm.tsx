'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { amountProblem } from '@/lib/amount'
import { api, errorText, fieldErrors, inr, type FundCard, type Holding, type Redemption, type Swp } from '@/lib/client'
import { Button, ChoiceChips, Loading, Note, Screen, SelectField, TextField } from '@/components/ui'

type Range = { min: number | null; max: number | null; multiple: number | null }
type Common = { availability: { available: boolean; reason: string | null }; holdings: (Holding & { name?: string | null })[] }
type RedeemLimits = Common & { limits: { amount: Range; units: Range } | null }
type SwpLimits = Common & { limits: (Range & { installments_min: number; dates: number[] }) | null }
type By = 'amount' | 'units' | 'all'

// Take money out of a fund the user holds: once (POST /api/redemptions → /redemptions/[id]) or as an SWP, a fixed amount
// every month (POST /api/swps → /swps/[id]). Both pages then take the OTP. Limits are FinPrim's (GET …/limits/[isin]);
// the server checks everything again.
export default function RedeemForm({ isin, mode, initialFolio }: { isin: string; mode: 'once' | 'swp'; initialFolio: string }) {
  const router = useRouter()
  const swp = mode === 'swp'
  const [limits, setLimits] = useState<RedeemLimits | SwpLimits | null>(null)
  const [fund, setFund] = useState<FundCard | null>(null)
  const [folio, setFolio] = useState(initialFolio)
  const [by, setBy] = useState<By>('amount')
  const [amount, setAmount] = useState('')
  const [units, setUnits] = useState('')
  const [day, setDay] = useState('')
  const [count, setCount] = useState('12')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<RedeemLimits | SwpLimits>(`/api/${swp ? 'swps' : 'redemptions'}/limits/${isin}`).then((l) => {
      setLimits(l)
      setBusy(false) // Next keeps visited pages alive: coming back here must not leave the button on "Please wait…"
      const sellable = l.holdings.filter((h) => h.redeemable_units > 0)
      setFolio((f) => (sellable.some((h) => h.folio_number === f) ? f : sellable[0]?.folio_number ?? ''))
      if (l.limits && 'dates' in l.limits) setDay(String(l.limits.dates[0] ?? 1))
    }, (e) => setError(errorText(e)))
    api<{ fund: FundCard }>(`/api/funds/${isin}`).then((d) => setFund(d.fund), () => {}) // only the name; the form works without it
  }, [isin, swp])

  if (!limits) return error ? <Screen back="/holdings" title="Redeem"><Note kind="error">{error}</Note></Screen> : <Loading />

  const sellable = limits.holdings.filter((h) => h.redeemable_units > 0)
  const held = sellable.find((h) => h.folio_number === folio)
  const plan = swp ? (limits as SwpLimits).limits : null
  const once = swp ? null : (limits as RedeemLimits).limits
  const range = plan ?? once?.amount
  const value = Number(amount)
  const amountErr = !amount ? 'Enter an amount'
    : (range ? amountProblem(value, { ...range, first_purchase: false }) : null)
      ?? (held && value > held.redeemable_amount ? `You can take out up to ${inr(held.redeemable_amount, 2)}` : null)
  const unitsErr = !(Number(units) > 0) ? 'Enter the units'
    : once?.units.min && Number(units) < once.units.min ? `The minimum for this fund is ${once.units.min} units`
      : held && Number(units) > held.redeemable_units ? `You can redeem up to ${held.redeemable_units} units` : null
  const least = plan?.installments_min ?? 1
  const countErr = Number(count) < least ? `At least ${least} payouts` : null
  const lasts = held && value > 0 ? Math.floor(held.redeemable_amount / value) : 0
  const tab = (m: 'once' | 'swp') => `/redeem/${isin}?${new URLSearchParams({ ...(folio ? { folio } : {}), ...(m === 'swp' ? { mode: 'swp' } : {}) })}`

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const shown: Record<string, string> = {}
    if ((swp || by === 'amount') && amountErr) shown.amount = amountErr
    if (!swp && by === 'units' && unitsErr) shown.units = unitsErr
    if (swp && countErr) shown.number_of_installments = countErr
    setErrors(shown); setError('')
    if (Object.keys(shown).length) return
    setBusy(true)
    const from = { isin, folio_number: folio }
    try {
      if (swp) {
        const d = await api<{ swp: Swp }>('/api/swps', { json: { ...from, amount: value, installment_day: Number(day), number_of_installments: Number(count) } })
        router.push(`/swps/${d.swp.id}`)
      } else {
        const what = by === 'all' ? { all: true } : by === 'units' ? { units: Number(units) } : { amount: value }
        const d = await api<{ redemption: Redemption }>('/api/redemptions', { json: { ...from, ...what } })
        router.push(`/redemptions/${d.redemption.id}`)
      }
    } catch (err) {
      const f = Object.fromEntries(Object.entries(fieldErrors(err)).map(([k, v]) => [k, v[0]]))
      setErrors(f)
      setError(Object.keys(f).length ? '' : errorText(err))
      setBusy(false)
    }
  }

  const amountField = (label: string) => (
    <div className="field">
      <label htmlFor="out-amount">{label}</label>
      <div className="prefix-input amount-input">
        <span>₹</span>
        <input id="out-amount" className="input" inputMode="numeric" autoComplete="off" value={amount} aria-invalid={Boolean(errors.amount)}
          onChange={(e) => { setAmount(e.target.value.replace(/\D/g, '').slice(0, 9)); setErrors({}) }} />
      </div>
      {errors.amount ? <span className="error">{errors.amount}</span>
        : <span className="dim small">{range?.min && range.min >= 1 ? `Min ${inr(range.min)} · ` : ''}Available {inr(held?.redeemable_amount, 2)}</span>}
    </div>
  )
  const ready = swp ? !amountErr : by === 'all' || (by === 'units' ? !unitsErr : !amountErr)
  const label = swp ? (ready ? `Start SWP of ${inr(value)} a month` : 'Start SWP')
    : by === 'all' ? 'Redeem everything' : !ready ? 'Redeem' : by === 'units' ? `Redeem ${units} units` : `Redeem ${inr(value)}`

  return (
    <Screen back="/holdings" title="Take money out">
      <form className="stack" onSubmit={submit} style={{ flex: 1 }}>
        <div className="chips" role="tablist" aria-label="How to take money out">
          <Link role="tab" aria-selected={!swp} className={`chip${swp ? '' : ' on'}`} href={tab('once')} replace>Redeem once</Link>
          <Link role="tab" aria-selected={swp} className={`chip${swp ? ' on' : ''}`} href={tab('swp')} replace>Every month (SWP)</Link>
        </div>
        <div className="stack" style={{ gap: 4 }}>
          <span className="dim small">{fund?.fund_house}</span>
          <h2>{fund?.name ?? limits.holdings[0]?.name ?? isin}</h2>
        </div>

        {!limits.availability.available || !held ? <Note kind="warning">{limits.availability.reason ?? 'You have no units of this fund to sell.'}</Note> : (
          <>
            {sellable.length > 1 && (
              <SelectField label="Folio" placeholder={null} value={folio} onChange={setFolio}
                options={sellable.map((h) => ({ value: h.folio_number, label: `${h.folio_number} · ${inr(h.redeemable_amount, 2)}` }))} />
            )}
            <dl className="card kv">
              {sellable.length === 1 && <><dt>Folio</dt><dd>{held.folio_number}</dd></>}
              <dt>Can sell now</dt><dd>{held.redeemable_units} units</dd>
              <dt>Worth about</dt><dd>{inr(held.redeemable_amount, 2)}</dd>
            </dl>

            {swp ? (
              <>
                {amountField('Amount every month')}
                <div className="form-grid">
                  <SelectField label="Day of the month" placeholder={null} value={day} onChange={setDay} error={errors.installment_day}
                    options={(plan?.dates.length ? plan.dates : Array.from({ length: 28 }, (_, i) => i + 1)).map((d) => ({ value: String(d), label: String(d) }))} />
                  <TextField label="Number of payouts" inputMode="numeric" value={count} error={errors.number_of_installments}
                    onChange={(e) => { setCount(e.target.value.replace(/\D/g, '').slice(0, 4)); setErrors({}) }} hint={`At least ${least}`} />
                </div>
                {!amountErr && !countErr && (
                  <p className="dim small">{inr(value)} on day {day} of every month, {count} times ({inr(value * Number(count))} in all), paid into your registered bank account.</p>
                )}
                {!amountErr && !countErr && lasts < Number(count) && (
                  <Note kind="warning">At today&apos;s value your units cover about {lasts} of these {count} payouts. The rest depend on how the fund grows.</Note>
                )}
              </>
            ) : (
              <>
                <ChoiceChips label="Redeem by" columns={3} value={by} onChange={(v) => { setBy(v as By); setErrors({}) }}
                  options={[{ value: 'amount', label: 'Amount' }, { value: 'units', label: 'Units' }, { value: 'all', label: 'Everything' }]} />
                {by === 'amount' && amountField('Amount to redeem')}
                {by === 'units' && (
                  <TextField label="Units to redeem" inputMode="decimal" autoComplete="off" value={units} error={errors.units}
                    onChange={(e) => { const v = e.target.value; if (/^\d*\.?\d{0,4}$/.test(v)) setUnits(v); setErrors({}) }} hint={`Available ${held.redeemable_units}`} />
                )}
                {by === 'all' && <p className="small">All {held.redeemable_units} units you can sell in this folio, worth about {inr(held.redeemable_amount, 2)} today.</p>}
                <p className="dim small">The final amount uses the fund&apos;s NAV on the day it is processed, less any exit load and tax. It is paid into your registered bank account.</p>
              </>
            )}
          </>
        )}
        {errors.folio_number && <Note kind="error">{errors.folio_number}</Note>}
        {error && <Note kind="error">{error}</Note>}
        <div className="spacer" />
        <Button primary type="submit" loading={busy} disabled={!limits.availability.available || !held}>{label}</Button>
      </form>
    </Screen>
  )
}
