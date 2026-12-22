'use client'

import Link from 'next/link'
import { useState } from 'react'
import { api, errorText, useMe } from '@/lib/client'
import { Button, Check, Loading, Note, Screen, TextField } from '@/components/ui'

type Kind = 'bank-account' | 'customer-data'
type Lookup = { id: string; status?: string; data?: Record<string, unknown>; [key: string]: unknown }
const CONSENT = 'I allow Aureva Wealth to fetch my bank account details using my phone number via Cybrilla and its partners.'

export default function LookupsPage() {
  const { me } = useMe()
  const [kind, setKind] = useState<Kind>('customer-data')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState(false)
  const [lookup, setLookup] = useState<Lookup | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (!me) return <Loading />
  const actualPhone = phone || me.phone
  const validPhone = /^[6-9]\d{9}$/.test(actualPhone)
  const canStart = validPhone && consent && (kind === 'bank-account' || name.trim().length > 0)

  async function start() {
    setBusy(true); setError(''); setLookup(null)
    try {
      const d = await api<{ lookup: Lookup }>(`/api/lookups/${kind}`, {
        json: { phone_number: actualPhone, ...(kind === 'customer-data' ? { name: name.trim() } : {}), consent },
      })
      setLookup(d.lookup)
    } catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }

  async function refresh() {
    if (!lookup) return
    setBusy(true); setError('')
    try { setLookup((await api<{ lookup: Lookup }>(`/api/lookups/${kind}/${lookup.id}`)).lookup) }
    catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }

  return (
    <Screen title="Look up your details" back="/profile" nav>
      <div className="stack">
        <p className="dim">With your consent, Cybrilla can look up customer details or bank-account details using your mobile number. Review any returned information before using it in your application.</p>
        <div className="row" role="group" aria-label="Lookup type">
          <button type="button" className={`chip${kind === 'customer-data' ? ' on' : ''}`} onClick={() => { setKind('customer-data'); setLookup(null); setError('') }}>Customer details</button>
          <button type="button" className={`chip${kind === 'bank-account' ? ' on' : ''}`} onClick={() => { setKind('bank-account'); setLookup(null); setError('') }}>Bank account</button>
        </div>
        <div className="form-grid">
          {kind === 'customer-data' && <TextField label="Name used for lookup" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />}
          <TextField label="Mobile number" inputMode="numeric" value={phone || me.phone}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} hint="Use the mobile number registered with the bank." />
        </div>
        <Check checked={consent} onChange={setConsent}>{CONSENT}</Check>
        <p className="dim small">The lookup may return sensitive personal or bank information. It is sent only to your signed-in session and is not saved in the app database by this lookup flow.</p>
        {error && <Note kind="error">{error}</Note>}
        <Button primary onClick={start} loading={busy} disabled={!canStart}>{kind === 'customer-data' ? 'Request customer details' : 'Request bank account details'}</Button>
        {lookup && (
          <section className="card stack" aria-live="polite">
            <div className="row"><strong>Lookup status</strong><span className="badge">{lookup.status ?? 'Submitted'}</span></div>
            {['pending', 'processing'].includes((lookup.status ?? '').toLowerCase())
              ? <Button onClick={refresh} loading={busy}>Check status</Button>
              : <pre className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(lookup, null, 2)}</pre>}
          </section>
        )}
        <Link className="btn" href="/profile">Back to profile</Link>
      </div>
    </Screen>
  )
}
