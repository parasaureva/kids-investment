'use client'

import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import { api, errorText, inr, useMe, type FundCard } from '@/lib/client'
import { ChoiceChips, Note, Screen, Spinner } from '@/components/ui'

type ListResponse = { funds: FundCard[]; total: number; facets?: { fund_houses: string[] } }

const PAGE_SIZES = [20, 50, 100]

// Step 3: browse funds (no KYC needed). GET /api/funds — every Treasury scheme_master fund FinPrim's Fund Scheme V2 has
// (poa_references.fp_funds). All details shown come from FinPrim.
export default function Funds() {
  const { me } = useMe({ required: false })
  const [q, setQ] = useState('')
  const [amc, setAmc] = useState('')
  const [option, setOption] = useState('')
  const [sort, setSort] = useState('name')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [pageInput, setPageInput] = useState('1')
  const [funds, setFunds] = useState<FundCard[] | null>(null)
  const [total, setTotal] = useState(0)
  const [facets, setFacets] = useState<ListResponse['facets']>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Filters and page changes fetch a fresh page. Debounce search so typing doesn't fire a request per key.
  useEffect(() => {
    let cancelled = false
    const params = new URLSearchParams({ limit: String(pageSize), sort, page: String(page) })
    if (q) params.set('q', q)
    if (amc) params.set('amc', amc)
    if (option) params.set('option', option)
    const t = setTimeout(() => {
      setLoading(true)
      setFunds(null)
      setError('')
      api<ListResponse>(`/api/funds?${params}`)
        .then((d) => {
          if (cancelled) return
          setFunds(d.funds); setTotal(d.total)
          if (d.facets) setFacets((f) => f ?? d.facets)
        })
        .catch((e) => { if (!cancelled) { setFunds(null); setError(errorText(e)) } })
        .finally(() => { if (!cancelled) setLoading(false) })
    }, 250)
    return () => { cancelled = true; clearTimeout(t) }
  }, [q, amc, option, sort, page, pageSize])

  // Keep the "go to page" box in step with the current page (adjusted during render, not in an effect).
  const [shownPage, setShownPage] = useState(page)
  if (shownPage !== page) {
    setShownPage(page)
    setPageInput(String(page))
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const firstFund = total === 0 ? 0 : (page - 1) * pageSize + 1
  const lastFund = Math.min(page * pageSize, total)
  function jumpToPage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!pageInput.trim()) return
    const requestedPage = Number(pageInput)
    if (!Number.isInteger(requestedPage)) return
    setPage(Math.min(pageCount, Math.max(1, requestedPage)))
  }

  return (
    <Screen title="Explore funds" nav wide right={!me && <Link className="btn small" href="/login">Log in</Link>}>
      <div className="filters">
        <div className="field">
          <label htmlFor="fund-search">Search</label>
          <input id="fund-search" className="input" placeholder="Fund name or ISIN" value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} />
        </div>
        <div className="field">
          <label htmlFor="fund-amc">Fund house</label>
          <select id="fund-amc" className="input" value={amc} onChange={(e) => { setAmc(e.target.value); setPage(1) }}>
            <option value="">All fund houses</option>
            {facets?.fund_houses.map((h) => <option key={h} value={h}>{h}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="fund-sort">Sort by</label>
          <select id="fund-sort" className="input" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1) }}>
            <option value="name">Fund name (A–Z)</option>
            <option value="fund_house">Fund house</option>
          </select>
        </div>
      </div>
      <ChoiceChips label="Option" wrap value={option} onChange={(v) => { setOption(v === option ? '' : v); setPage(1) }}
        options={[{ value: 'growth', label: 'Growth' }, { value: 'idcw', label: 'IDCW' }]} />

      {error && <Note kind="error">{error}</Note>}
      {loading && <div className="center"><Spinner /></div>}
      {funds && <p className="dim small">Showing {firstFund.toLocaleString('en-IN')}–{lastFund.toLocaleString('en-IN')} of {total.toLocaleString('en-IN')} funds</p>}
      <div className="grid">
        {funds?.map((f) => (
          <Link key={f.isin} href={`/funds/${f.isin}`} className="card link stack" style={{ gap: 8 }}>
            <strong>{f.name}</strong>
            <span className="dim small">{f.fund_house} · {f.plan} · {f.option}{!f.active ? ' · Not active' : ''}</span>
            <div className="returns" style={{ marginTop: 'auto' }}>
              <div><span className="dim small">Min. investment</span><span>{f.lumpsum ? inr(f.min_investment) : 'Not allowed'}</span></div>
              <div><span className="dim small">Min. additional</span><span>{f.lumpsum ? inr(f.min_additional) : '—'}</span></div>
              <div><span className="dim small">SIP</span><span>{f.sip ? 'Yes' : 'No'}</span></div>
            </div>
          </Link>
        ))}
      </div>
      {funds?.length === 0 && <p className="dim">No funds match.</p>}
      {funds && total > 0 && <nav className="pagination" aria-label="Fund pages">
        <label className="page-size">
          <span className="dim small">Funds per page</span>
          <select className="input" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1) }} disabled={loading}>
            {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <button className="btn small" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1 || loading}>Previous</button>
        <span className="dim small page-count" aria-live="polite">Page {page} of {pageCount}</span>
        <button className="btn small" onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={page === pageCount || loading}>Next</button>
        <form className="page-jump" onSubmit={jumpToPage}>
          <label className="dim small" htmlFor="fund-page-number">Go to page</label>
          <input id="fund-page-number" className="input" type="number" min={1} max={pageCount} step={1} value={pageInput}
            onChange={(e) => setPageInput(e.target.value)} disabled={loading} />
          <button className="btn small" type="submit" disabled={loading}>Go</button>
        </form>
      </nav>}
    </Screen>
  )
}
