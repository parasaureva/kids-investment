'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, fieldErrors, onboardingPath, useLookupPrefill, useMe, type LookupPrefill, type Me } from '@/lib/client'
import { Button, Check, ChoiceChips, DoFirst, FetchedNote, Loading, Note, Screen, SelectField, Steps, TextField } from '@/components/ui'
import { GENDER, INCOME, OCCUPATION, PEP, WEALTH, opts } from '@/lib/options'

// "About you": page 1 of 2 after the KYC check (page 2 is the nominee, /onboarding). One set of questions, answered once;
// the answers go to the KYC form (if needed), FinPrim and the bank account (src/lib/about.ts). Country of birth is India. What "Fetch my details"
// found (gender, occupation, income, email, address) is filled in and marked "Fetched for you"; every field stays editable.

type Addr = { line1: string; line2: string; line3: string; postal_code: string }
type Values = {
  marital_status: string | null; father_name: string | null; spouse_name: string | null; pep_details: string | null
  place_of_birth: string | null; country_of_birth: string; source_of_wealth: string | null; preferred_payment_mode: string
  gender: string | null; occupation: string | null; income_slab: string | null; email: string | null; address: Addr | null
}
type View = { saved: boolean; needs_kyc_form: boolean; known: { name: string | null; date_of_birth: string | null; phone: string }; values: Values }

const MARITAL = opts([['unmarried', 'Unmarried'], ['married', 'Married'], ['others', 'Other']])
const PAYMENT = opts([['UPI', 'UPI'], ['NETBANKING', 'Netbanking']])
const EMPTY_ADDR: Addr = { line1: '', line2: '', line3: '', postal_code: '' }

export default function AboutPage() {
  const { me } = useMe()
  const [view, setView] = useState<View | null>(null)
  const [error, setError] = useState('')
  const fetched = useLookupPrefill()

  useEffect(() => {
    api<View>('/api/about').then(setView, (e) => setError(errorText(e)))
  }, [])

  if (!me || !fetched || (!view && !error)) return <Loading />
  // Before the KYC check has started, the user still has to confirm PAN, name and date of birth.
  if (me.kyc_status === 'NOT_STARTED') return <DoFirst title="About you" back="/bank" text="Confirm your PAN, name and date of birth before this." href="/kyc" label="Go to PAN details" />
  if (!view) return <Screen back="/bank" title="About you"><Note kind="error">{error}</Note></Screen>
  return <AboutForm view={view} fetched={fetched} />
}

const FETCHED = 'Fetched for you. Please check it.'

function AboutForm({ view, fetched }: { view: View; fetched: LookupPrefill }) {
  const router = useRouter()
  const start = view.values
  const [v, setV] = useState<Values>({ ...start, address: start.address ?? EMPTY_ADDR })
  const [declared, setDeclared] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const set = <K extends keyof Values>(k: K) => (x: Values[K]) => setV((s) => ({ ...s, [k]: x }))
  const addr = v.address ?? EMPTY_ADDR
  const setAddr = (k: keyof Addr) => (e: React.ChangeEvent<HTMLInputElement>) =>
    set('address')({ ...addr, [k]: k === 'postal_code' ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value })

  // "Fetched for you" under a field that still holds what the lookup found.
  const lookedUp: Record<string, string | null | undefined> = {
    gender: fetched.details?.gender, occupation: fetched.details?.occupation, income_slab: fetched.details?.income_slab,
    email: fetched.details?.email ?? fetched.kyc?.email,
  }
  const hint = (k: 'gender' | 'occupation' | 'income_slab' | 'email') => (lookedUp[k] && v[k] === lookedUp[k] ? FETCHED : undefined)
  const addrHint = (k: keyof Addr) => {
    const f = fetched.address?.[k]
    return f && addr[k] === f ? FETCHED : undefined
  }
  const anyFetched = Object.values(lookedUp).some(Boolean) || Boolean(fetched.address?.line1)
  const married = v.marital_status === 'married'

  // Marital status and the father's / spouse's name are optional unless the KYC form needs them.
  const required = view.needs_kyc_form
  const optional = required ? '' : ' (optional)'
  const namesDone = !required || Boolean(v.marital_status && (married ? v.spouse_name?.trim() : v.father_name?.trim()))
  const complete = Boolean(namesDone && v.pep_details
    && v.place_of_birth?.trim() && v.source_of_wealth && v.preferred_payment_mode
    && v.gender && v.occupation && v.income_slab && /^\S+@\S+\.\S+$/.test(v.email ?? '')
    && addr.line1.trim() && /^[1-9]\d{5}$/.test(addr.postal_code) && (!view.needs_kyc_form || declared))

  async function submit() {
    setBusy(true); setError(''); setErrors({})
    try {
      // KYC rules need the user's location for the KYC form; asked here so the form needs no screen of its own.
      let geo: { latitude: number; longitude: number } | undefined
      if (view.needs_kyc_form) {
        const p = await new Promise<{ latitude: number; longitude: number } | null>((resolve) => {
          if (!navigator.geolocation) return resolve(null)
          navigator.geolocation.getCurrentPosition((x) => resolve({ latitude: x.coords.latitude, longitude: x.coords.longitude }), () => resolve(null), { timeout: 8000 })
        })
        if (!p && process.env.NODE_ENV === 'production') { setError('Allow location access to continue (KYC rules require it)'); return }
        const c = p ?? { latitude: 19.076, longitude: 72.8777 } // development without location: Mumbai
        geo = { latitude: Number(c.latitude.toFixed(6)), longitude: Number(c.longitude.toFixed(6)) } // POA: up to 6 decimals
      }
      await api('/api/about', {
        json: {
          pep_details: v.pep_details, place_of_birth: v.place_of_birth?.trim(),
          ...(v.marital_status ? { marital_status: v.marital_status } : {}),
          ...(married && v.spouse_name?.trim() ? { spouse_name: v.spouse_name.trim() } : {}),
          ...(!married && v.father_name?.trim() ? { father_name: v.father_name.trim() } : {}),
          country_of_birth: 'IN', source_of_wealth: v.source_of_wealth, preferred_payment_mode: v.preferred_payment_mode,
          gender: v.gender, occupation: v.occupation, income_slab: v.income_slab, email: v.email?.trim(),
          address: { line1: addr.line1.trim(), postal_code: addr.postal_code, ...(addr.line2.trim() ? { line2: addr.line2.trim() } : {}), ...(addr.line3.trim() ? { line3: addr.line3.trim() } : {}) },
          ...(view.needs_kyc_form ? { kyc_declarations: declared, geo_location: geo } : {}),
        },
      })
      const fresh = await api<{ user: Me }>('/api/me')
      router.replace(onboardingPath(fresh.user))
    } catch (e) {
      const f = Object.fromEntries(Object.entries(fieldErrors(e)).map(([k, x]) => [k, x[0]]))
      setErrors(f)
      setError(Object.keys(f).length ? `Please fix: ${Object.values(f).join(' · ')}` : errorText(e))
    } finally { setBusy(false) }
  }

  return (
    <Screen roomy back="/bank" title="About you">
      <Steps total={2} current={1} />
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <h1>A few details about you</h1>
        {anyFetched && <FetchedNote what="some of these details" />}
        <dl className="card kv cols">
          <dt>Name</dt><dd>{view.known.name}</dd>
          <dt>Date of birth</dt><dd>{view.known.date_of_birth}</dd>
          <dt>Mobile</dt><dd>+91 {view.known.phone}</dd>
        </dl>

        <div className="form-grid">
          <ChoiceChips label={`Marital status${optional}`} options={MARITAL} value={v.marital_status ?? undefined} onChange={set('marital_status')} columns={3} error={errors.marital_status} />
          {married
            ? <TextField label={`Spouse's name${optional}`} value={v.spouse_name ?? ''} error={errors.spouse_name} onChange={(e) => set('spouse_name')(e.target.value)} />
            : <TextField label={`Father's name${optional}`} value={v.father_name ?? ''} error={errors.father_name} onChange={(e) => set('father_name')(e.target.value)} />}
          <SelectField label="Political exposure" options={PEP} value={v.pep_details ?? undefined} onChange={set('pep_details')} error={errors.pep_details} />
          <TextField label="Place of birth (city)" value={v.place_of_birth ?? ''} error={errors.place_of_birth} onChange={(e) => set('place_of_birth')(e.target.value)} />
          <SelectField label="Main source of money you invest" options={WEALTH} value={v.source_of_wealth ?? undefined} onChange={set('source_of_wealth')} error={errors.source_of_wealth} />
          <TextField label="Email" type="email" value={v.email ?? ''} error={errors.email} hint={hint('email')} onChange={(e) => set('email')(e.target.value)} />
          <SelectField label="Gender" options={GENDER} value={v.gender ?? undefined} onChange={set('gender')} error={errors.gender} hint={hint('gender')} />
          <SelectField label="Occupation" options={OCCUPATION} value={v.occupation ?? undefined} onChange={set('occupation')} error={errors.occupation} hint={hint('occupation')} />
          <SelectField label="Annual income" options={INCOME} value={v.income_slab ?? undefined} onChange={set('income_slab')} error={errors.income_slab} hint={hint('income_slab')} />
        </div>
        <ChoiceChips label="How do you prefer to pay?" options={PAYMENT} value={v.preferred_payment_mode} onChange={set('preferred_payment_mode')} />

        <h2 className="section-title">Your address</h2>
        <div className="form-grid">
          <TextField label="House / flat, building" value={addr.line1} error={errors['address.line1']} hint={addrHint('line1')} onChange={setAddr('line1')} />
          <TextField label="Street, area (optional)" value={addr.line2} error={errors['address.line2']} hint={addrHint('line2')} onChange={setAddr('line2')} />
          <TextField label="Landmark (optional)" value={addr.line3} error={errors['address.line3']} hint={addrHint('line3')} onChange={setAddr('line3')} />
          <TextField label="Pincode" inputMode="numeric" value={addr.postal_code} error={errors['address.postal_code']} onChange={setAddr('postal_code')}
            hint={addrHint('postal_code') ? `${FETCHED} City and state come from the pincode.` : 'City and state are filled in from the pincode.'} />
        </div>

        {view.needs_kyc_form && (
          <Check checked={declared} onChange={setDeclared}>
            I declare that I am an Indian resident, that the details in this KYC form are true and belong to me, and that I am
            not debarred from dealing in securities by SEBI or any other authority.
          </Check>
        )}
        {error && <Note kind="error">{error}</Note>}
        <Button primary type="submit" loading={busy} disabled={!complete}>Continue</Button>
      </form>
    </Screen>
  )
}
