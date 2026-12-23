'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import {
  api, errorText, fmtDateTime, inr, onboardingPath, pct, REDEMPTION_LABEL, redemptionAsk, SIP_LABEL, useMe,
  type ApiFailure, type Holdings, type Redemption, type Swp,
} from '@/lib/client'
import { Loading, Note, Screen } from '@/components/ui'

const tone = (n: number | null) => (n === null || n === 0 ? '' : n > 0 ? 'up' : 'down')

// What the user holds (GET /api/holdings, live from FinPrim), purchases whose units aren't allotted yet, their SWPs and
// redemptions. Each holding opens /redeem/[isin] to sell units or start an SWP.
export default function HoldingsPage() {
  const { me } = useMe()
  const [data, setData] = useState<Holdings | null>(null)
  const [redemptions, setRedemptions] = useState<Redemption[]>([])
  const [swps, setSwps] = useState<Swp[]>([])
  const [error, setError] = useState<ApiFailure | null>(null)

  useEffect(() => {
    api<Holdings>('/api/holdings').then(setData, setError)
    // Our own copies: they still show when FinPrim can't be reached.
    api<{ redemptions: Redemption[] }>('/api/redemptions').then((d) => setRedemptions(d.redemptions), () => {})
    api<{ swps: Swp[] }>('/api/swps').then((d) => setSwps(d.swps), () => {})
  }, [])

  if (!me || (!data && !error)) return <Loading />
  const t = data?.totals
  const money = redemptions.filter((r) => !r.swp_id) // SWP instalments are on their SWP's page

  return (
    <Screen nav wide title="Holdings">
      {error && (error.code === 'not_ready' && !me.can_invest ? (
        <div className="center">
          <p className="dim">Finish setting up your investment account to start investing.</p>
          <Link className="btn primary" href={onboardingPath(me)}>Continue sign-up</Link>
        </div>
      ) : <Note kind="error">{errorText(error)}</Note>)}

      {data && t && data.holdings.length > 0 && (
        <div className="card returns">
          <div><span className="dim small">Current value</span><strong style={{ fontSize: 22 }}>{inr(t.value)}</strong></div>
          <div><span className="dim small">Invested</span><strong style={{ fontSize: 22 }}>{inr(t.invested)}</strong></div>
          <div><span className="dim small">Gain</span><strong className={tone(t.gain)} style={{ fontSize: 22 }}>{inr(t.gain)}{t.gain_percent !== null && <span className="small"> {pct(t.gain_percent)}</span>}</strong></div>
        </div>
      )}
      {data && data.holdings.length === 0 && data.processing.length === 0 && (
        <div className="center">
          <p className="dim">You don&apos;t hold any funds yet.</p>
          <Link className="btn primary" href="/funds">Browse funds</Link>
        </div>
      )}

      <div className="grid">
        {data?.holdings.map((h) => {
          const to = `/redeem/${h.isin}?folio=${encodeURIComponent(h.folio_number)}`
          return (
            <div key={`${h.isin}-${h.folio_number}`} className="card stack">
              <div className="stack" style={{ gap: 4 }}>
                <span className="dim small">{h.fund.fund_house}</span>
                <strong>{h.fund.name}</strong>
                <span className="dim small">Folio {h.folio_number}</span>
              </div>
              <dl className="kv">
                <dt>Value</dt><dd><strong>{inr(h.value, 2)}</strong></dd>
                <dt>Invested</dt><dd>{inr(h.invested, 2)}</dd>
                <dt>Gain</dt><dd className={tone(h.gain)}>{inr(h.gain, 2)}{h.gain_percent !== null && ` (${pct(h.gain_percent)})`}</dd>
                <dt>Units</dt><dd>{h.units}</dd>
                {h.redeemable_units !== h.units && <><dt>Can sell now</dt><dd>{h.redeemable_units}</dd></>}
                <dt>NAV{h.nav_date ? ` on ${h.nav_date}` : ''}</dt><dd>{inr(h.nav, 4)}</dd>
              </dl>
              {h.redeemable_units > 0 ? (
                <div className="row" style={{ gap: 8, marginTop: 'auto' }}>
                  <Link className="btn" href={to}>Redeem</Link>
                  <Link className="btn" href={`${to}&mode=swp`}>Start SWP</Link>
                </div>
              ) : <span className="dim small">None of these units can be sold yet.</span>}
            </div>
          )
        })}
      </div>

      {data && data.processing.length > 0 && (
        <>
          <h2 className="section-title">Waiting for units</h2>
          <p className="dim small">Paid, and with the fund house. These move up to your holdings once the units are allotted.</p>
          <div className="grid">
            {data.processing.map((p) => (
              <Link key={p.order_id} href={`/orders/${p.order_id}`} className="card link stack" style={{ gap: 6 }}>
                <span className="dim small">{p.fund.fund_house}</span>
                <strong>{p.fund.name}</strong>
                <span>{inr(p.amount)}<span className="dim small"> · {p.sip_id ? 'SIP instalment' : 'One-time'}{p.scheduled_on ? ` · processing ${p.scheduled_on}` : ''}</span></span>
              </Link>
            ))}
          </div>
        </>
      )}

      {swps.length > 0 && (
        <>
          <h2 className="section-title">SWPs</h2>
          <div className="grid">
            {swps.map((s) => (
              <Link key={s.id} href={`/swps/${s.id}`} className="card link stack" style={{ gap: 6 }}>
                <strong>{s.fund.name}</strong>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span>{inr(s.amount)}<span className="dim small"> a month on day {s.installment_day}</span></span>
                  <span className={`badge ${SIP_LABEL[s.step].tone}`}>{SIP_LABEL[s.step].label}</span>
                </div>
                <span className="dim small">{s.number_of_installments} payouts{s.next_installment_date && s.step === 'active' ? ` · next ${s.next_installment_date}` : ''}</span>
              </Link>
            ))}
          </div>
        </>
      )}

      {money.length > 0 && (
        <>
          <h2 className="section-title">Redemptions</h2>
          <div className="grid">
            {money.map((r) => (
              <Link key={r.id} href={`/redemptions/${r.id}`} className="card link stack" style={{ gap: 6 }}>
                <strong>{r.fund.name}</strong>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span>{r.redeemed_amount !== null ? inr(r.redeemed_amount, 2) : redemptionAsk(r)}</span>
                  <span className={`badge ${REDEMPTION_LABEL[r.step].tone}`}>{REDEMPTION_LABEL[r.step].label}</span>
                </div>
                <span className="dim small">{fmtDateTime(r.created_at)} · Order {r.old_id ?? '—'}</span>
              </Link>
            ))}
          </div>
        </>
      )}
    </Screen>
  )
}
