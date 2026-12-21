'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, errorText, fmtDateTime, inr, ORDER_LABEL, useMe, type Order } from '@/lib/client'
import { Loading, Note, Screen } from '@/components/ui'

// All the user's orders, newest first (GET /api/orders: FinPrim purchases in poa_app.fp_purchases).
export default function Orders() {
  const { me } = useMe()
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ orders: Order[] }>('/api/orders').then((d) => setOrders(d.orders), (e) => setError(errorText(e)))
  }, [])

  if (!me || (!orders && !error)) return <Loading />
  return (
    <Screen title="Orders" nav wide>
      {error && <Note kind="error">{error}</Note>}
      {orders && orders.length === 0 && (
        <div className="center">
          <p className="dim">No orders yet.</p>
          <Link className="btn primary" href="/funds">Browse funds</Link>
        </div>
      )}
      <div className="grid">
        {orders?.map((o) => {
          const tag = ORDER_LABEL[o.step]
          return (
            <Link key={o.id} href={`/orders/${o.id}`} className="card link stack" style={{ gap: 8 }}>
              <span className="dim small">{o.fund.fund_house}</span>
              <strong>{o.fund.name}</strong>
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <span>{inr(o.amount)}{o.units ? <span className="dim small"> · {o.units} units</span> : null}</span>
                <span className={`badge ${tag.tone}`}>{tag.label}</span>
              </div>
              <span className="dim small">{fmtDateTime(o.created_at)} · {o.plan ? 'SIP instalment' : 'One-time'} · Order {o.old_id ?? '—'}</span>
            </Link>
          )
        })}
      </div>
    </Screen>
  )
}
