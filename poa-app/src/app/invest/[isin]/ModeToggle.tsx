'use client'

import Link from 'next/link'

/** One-time or SIP, at the top of /invest/[isin] (?mode=sip). */
export default function ModeToggle({ isin, mode }: { isin: string; mode: 'once' | 'sip' }) {
  return (
    <div className="chips" style={{ gridTemplateColumns: '1fr 1fr' }} role="tablist" aria-label="How to invest">
      <Link role="tab" aria-selected={mode === 'once'} className={`chip${mode === 'once' ? ' on' : ''}`} href={`/invest/${isin}`} replace>One-time</Link>
      <Link role="tab" aria-selected={mode === 'sip'} className={`chip${mode === 'sip' ? ' on' : ''}`} href={`/invest/${isin}?mode=sip`} replace>SIP</Link>
    </div>
  )
}
