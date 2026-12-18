'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, inr, onboardingPath, pct, useMe, type FundCard } from '@/lib/client'
import { Button, Loading, Note, Screen } from '@/components/ui'

type Fund = FundCard & {
  purchasable: boolean
  not_purchasable_reason: string | null
  rules: {
    min_purchase: number | null; min_additional_purchase: number | null; sip_available: boolean; redemption_allowed: boolean
    min_redemption: number | null; lock_in_days: number | null; cutoff_time: string | null
  } | null
  extras: {
    aum_crore: number | null; expense_ratio: number | null; risk: string | null; rating: number | null
    benchmark: string | null; fund_managers: string[]; exit_load: string | null; inception_date: string | null
  } | null
  risk_stats: { max_drawdown: number | null; sharpe_3y: number | null; volatility_3y: number | null }
}
type Point = { date: string; value: number }

// Chart periods in calendar months (NAVs only exist on trading days, so count by date, not by points).
const PERIODS: Record<string, number> = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12, '3Y': 36, '5Y': 60 }

function NavChart({ points }: { points: Point[] }) {
  if (points.length < 2) return <p className="dim small">No NAV history.</p>
  const changes = points.map((p) => ((p.value / points[0].value) - 1) * 100)
  const rawMin = Math.min(...changes), rawMax = Math.max(...changes)
  const span = rawMax - rawMin || 1
  const min = rawMin - span * 0.12, max = rawMax + span * 0.12
  const width = 720, height = 300, left = 66, right = 710, top = 18, bottom = 238
  const x = (i: number) => left + (i / (points.length - 1)) * (right - left)
  const y = (v: number) => bottom - ((v - min) / (max - min)) * (bottom - top)
  const line = changes.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')
  const area = `${line} L${right},${bottom} L${left},${bottom} Z`
  const ticks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4)
  const dateLabel = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' })
  const dateIndexes = [0, Math.round((points.length - 1) / 3), Math.round(((points.length - 1) * 2) / 3), points.length - 1]
  return (
    <svg className="nav-chart-plot" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`NAV performance chart from ${dateLabel(points[0].date)} to ${dateLabel(points[points.length - 1].date)}`}>
      <defs>
        <linearGradient id="nav-chart-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--positive)" stopOpacity="0.24" />
          <stop offset="100%" stopColor="var(--positive)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((tick, i) => <g key={i}>
        <line x1={left} x2={right} y1={y(tick)} y2={y(tick)} className="nav-chart-gridline" />
        <text x={left - 10} y={y(tick) + 4} textAnchor="end" className="nav-chart-label">{tick >= 0 ? '+' : ''}{tick.toFixed(1)}%</text>
      </g>)}
      {min < 0 && max > 0 && <line x1={left} x2={right} y1={y(0)} y2={y(0)} className="nav-chart-baseline" />}
      <path d={area} fill="url(#nav-chart-fill)" />
      <path d={line} className="nav-chart-line" vectorEffect="non-scaling-stroke" />
      <circle cx={right} cy={y(changes[changes.length - 1])} r="4" className="nav-chart-point" />
      {dateIndexes.map((index, i) => <text key={`${index}-${i}`} x={x(index)} y={height - 8} textAnchor={i === 0 ? 'start' : i === dateIndexes.length - 1 ? 'end' : 'middle'} className="nav-chart-label">{dateLabel(points[index].date)}</text>)}
    </svg>
  )
}

const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')

// Fund detail (surplo's data). "Invest" checks the onboarding stage: not READY → KYC flow; READY → /invest/[isin].
export default function FundDetail({ isin }: { isin: string }) {
  const router = useRouter()
  const { me } = useMe({ required: false })
  const [fund, setFund] = useState<Fund | null>(null)
  const [history, setHistory] = useState<Point[]>([])
  const [period, setPeriod] = useState('1Y')
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ fund: Fund; nav_history: Point[] }>(`/api/funds/${isin}`)
      .then((d) => { setFund(d.fund); setHistory(d.nav_history) })
      .catch((e) => setError(errorText(e)))
  }, [isin])

  const shown = useMemo(() => {
    if (!history.length) return history
    const months = PERIODS[period]
    const from = new Date(`${history[history.length - 1].date}T00:00:00`)
    from.setMonth(from.getMonth() - months)
    const cutoff = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, '0')}-${String(from.getDate()).padStart(2, '0')}`
    return history.filter((p) => p.date >= cutoff)
  }, [history, period])
  const change = shown.length > 1 ? ((shown[shown.length - 1].value / shown[0].value) - 1) * 100 : null
  const latest = history[history.length - 1] ?? (fund?.nav ? { date: fund.nav.date ?? '', value: fund.nav.value } : null)

  function invest() {
    if (!me) return router.push('/login')
    if (!me.can_invest) return router.push(onboardingPath(me))
    router.push(`/invest/${isin}`)
  }

  if (error) return <Screen back="/funds" nav wide><Note kind="error">{error}</Note></Screen>
  if (!fund) return <Loading />
  const r = fund.rules, x = fund.extras

  return (
    <Screen back="/funds" title={fund.fund_house ?? undefined} wide nav>
      <div className="split">
        <div className="stack" style={{ gap: 16 }}>
          <div className="stack">
            <h2>{fund.name}</h2>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              {fund.category && <span className="badge">{fund.category}</span>}
              {fund.sub_category && <span className="badge">{fund.sub_category}</span>}
              <span className="badge">{fund.plan}</span>
              {x?.risk && <span className="badge warning">{x.risk}</span>}
              {x?.rating ? <span className="badge">{'★'.repeat(x.rating)}</span> : null}
            </div>
          </div>
          <div className="card nav-chart-card">
            <div className="nav-chart-summary">
              <div className="nav-chart-current">
                <span className="dim small">NAV as of {fmtDate(latest?.date)}</span>
                <strong>{latest ? inr(latest.value, 4) : '—'}</strong>
              </div>
              <div className="nav-chart-performance">
                <span className="dim small">{period} return</span>
                <strong className={change === null ? 'dim' : change >= 0 ? 'up' : 'down'}>{change === null ? '—' : pct(change)}</strong>
              </div>
            </div>
            <div className="nav-chart-periods" role="group" aria-label="Chart period">
              {Object.keys(PERIODS).map((key) => <button key={key} type="button" className={period === key ? 'on' : ''}
                aria-pressed={period === key} onClick={() => setPeriod(key)}>{key}</button>)}
            </div>
            <NavChart points={shown} />
          </div>
        </div>

        <div className="stack" style={{ gap: 16 }}>
          <dl className="card kv">
            <dt>Min. first investment</dt><dd>{inr(r?.min_purchase)}</dd>
            <dt>Min. additional</dt><dd>{inr(r?.min_additional_purchase)}</dd>
            <dt>SIP</dt><dd>{r?.sip_available ? 'Available' : 'Not available'}</dd>
            <dt>Min. redemption</dt><dd>{inr(r?.min_redemption)}</dd>
            <dt>Lock-in</dt><dd>{r?.lock_in_days ? `${r.lock_in_days} days` : 'None'}</dd>
            <dt>Cut-off time</dt><dd>{r?.cutoff_time?.slice(0, 5) ?? '—'}</dd>
            <dt>AUM</dt><dd>{x?.aum_crore ? `₹${x.aum_crore.toLocaleString('en-IN')} Cr` : '—'}</dd>
            <dt>Expense ratio</dt><dd>{x?.expense_ratio ? `${x.expense_ratio}%` : '—'}</dd>
            <dt>Benchmark</dt><dd>{x?.benchmark ?? '—'}</dd>
            <dt>Fund manager</dt><dd>{x?.fund_managers.length ? x.fund_managers.join(', ') : '—'}</dd>
            <dt>Launched</dt><dd>{fmtDate(x?.inception_date)}</dd>
            <dt>Max drawdown</dt><dd>{pct(fund.risk_stats.max_drawdown)}</dd>
            <dt>ISIN</dt><dd>{fund.isin}</dd>
          </dl>
          {x?.exit_load && <div className="card small"><span className="dim">Exit load: </span>{x.exit_load}</div>}
          {!fund.purchasable && <Note kind="warning">{fund.not_purchasable_reason ?? 'This fund isn’t open for purchase right now.'}</Note>}
          {me && !me.can_invest && <Note>Complete KYC to unlock investing.</Note>}
          <Button primary onClick={invest} disabled={!fund.purchasable}>
            {!me ? 'Log in to invest' : me.can_invest ? 'Invest' : 'Complete KYC to invest'}
          </Button>
        </div>
      </div>
    </Screen>
  )
}
