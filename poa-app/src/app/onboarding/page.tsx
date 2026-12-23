'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, errorText, fieldErrors, onboardingPath, useMe } from '@/lib/client'
import { Button, Check, ChoiceChips, DoFirst, Loading, Note, Screen, SelectField, Spinner, Steps, TextField, type Option } from '@/components/ui'
import { GENDER, INCOME, OCCUPATION, PEP, RELATIONSHIP, WEALTH, opts } from '@/lib/options'

// After KYC and the bank check: set the investor up on FinPrim, one screen per step.
//   details  POST /api/onboarding/details  → FinPrim investor profile + phone + email
//   address  POST /api/onboarding/address  → FinPrim address
//   nominee  POST /api/onboarding/nominee  → FinPrim related party (or opt-out, saved as a consent)
//   finish   POST /api/onboarding/finish   → FinPrim bank account + MF investment account; user → READY
// Where each one is stored: src/lib/onboarding.ts.
// Countries come from poa_references.ref_country (GET /api/reference/ref_country); the other lists are FinPrim's values below.

type Step = 'kyc' | 'bank' | 'details' | 'address' | 'nominee' | 'finish' | 'done'
type View = {
  next: Step
  has_about: boolean
  done: {
    profile: { id: string; name: string; occupation: string; country_of_birth: string | null; tax_countries: string[] } | null
    phone: { id: string; number: string } | null
    email: { id: string; email: string | null } | null
    address: { id: string; line1: string; city: string; state: string; postal_code: string } | null
    nominee: { id: string; name: string; relationship: string } | null
    nominee_opt_out: boolean
    bank: { id: string; bank_name: string | null; last4: string } | null
    app_bank: { bank_name: string | null; last4: string; verified: boolean } | null
    account: { id: string } | null
  }
  prefill: {
    name: string | null; pan: string | null; date_of_birth: string | null; email: string | null; phone: string
    gender: string | null; occupation: string | null; income_slab: string | null; pep_details: string | null
    country_of_birth: string | null; place_of_birth: string | null
    other_tax_residencies: { country: string; taxid_number: string }[]; tax_answered: boolean; from_kyc: string[]
    /** Fetched by "Fetch my details" (consent boxes on /login): still asked, but filled in. */
    address: { line1: string; line2: string; line3: string; postal_code: string | null } | null; from_lookup: string[]
  }
}

const label = (options: Option[], v: string | null | undefined) => options.find((o) => o.value === v)?.label ?? v ?? ''
// What statements show about the nominee (folio_defaults.nominations_info_visibility).
const VISIBILITY = opts([['show_all_nominee_names', 'All nominee names'], ['show_nomination_status', 'Only that I have a nominee']])
const PROOF = opts([['pan', 'PAN'], ['aadhaar', 'Aadhaar (last 4)'], ['passport', 'Passport'], ['driving_licence', 'Driving licence']])

const STEPS: Step[] = ['details', 'address', 'nominee', 'finish']
const TITLE: Record<string, string> = { details: 'Your details', address: 'Your address', nominee: 'Nominee', finish: 'Review', done: 'All set' }

const age = (dob: string) => {
  const t = Date.parse(dob)
  if (Number.isNaN(t)) return null
  const b = new Date(t), n = new Date()
  return n.getFullYear() - b.getFullYear() - (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate()) ? 1 : 0)
}

/** Field errors keyed by dotted path, e.g. 'contact.address.line1' (from /api/onboarding/[step]), first message each. */
const flat = (e: unknown) => Object.fromEntries(Object.entries(fieldErrors(e)).map(([k, v]) => [k, v[0]]))

export default function OnboardingPage() {
  const { me, reload } = useMe()
  const [view, setView] = useState<View | null>(null)
  const [countries, setCountries] = useState<Option[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api<View>('/api/onboarding').then(setView, (e) => setError(errorText(e)))
    api<{ rows: { api_value: string; description: string }[] }>('/api/reference/ref_country')
      .then((r) => setCountries(r.rows.map((x) => ({ value: x.api_value, label: x.description }))), (e) => setError(errorText(e)))
  }, [])

  /** Posts a step; `then` posts the next one straight after when it is due (nominee → create the account). */
  async function post(step: string, json: unknown, then?: [string, unknown]) {
    let v = await api<View>(`/api/onboarding/${step}`, { json })
    if (then && v.next === then[0]) {
      try { v = await api<View>(`/api/onboarding/${then[0]}`, { json: then[1] }) } catch (e) { setView(v); throw e }
    }
    setView(v)
    if (v.next === 'done') reload()
    window.scrollTo(0, 0)
  }

  // "About you" (/about) has the answers for the details and address steps: make them without a screen.
  const auto = Boolean(view?.has_about && (view.next === 'details' || view.next === 'address'))
  const [prepare, setPrepare] = useState<{ tried: boolean; busy: boolean; error: string }>({ tried: false, busy: false, error: '' })
  useEffect(() => {
    if (!auto || prepare.tried) return
    void Promise.resolve().then(async () => {
      setPrepare({ tried: true, busy: true, error: '' })
      try { await post('prepare', {}); setPrepare({ tried: true, busy: false, error: '' }) } catch (e) { setPrepare({ tried: true, busy: false, error: errorText(e) }) }
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps -- post is a plain function; run once when due.
  }, [auto, prepare.tried])

  if (!me || ((!view || !countries) && !error)) return <Loading />
  if (!view || !countries) return <Screen roomy back={me.has_about ? '/about' : '/bank'} title="Investor details"><Note kind="error">{error}</Note></Screen>

  // The nominee is saved on FinPrim, which needs a verified KYC and bank account.
  if (view.next === 'kyc') return <DoFirst title="Nominee" back={me.has_about ? '/about' : '/bank'} text="Your KYC has to be verified before you add a nominee." href={onboardingPath(me)} label="Continue with KYC" />
  if (view.next === 'bank') return <DoFirst title="Nominee" back="/bank" text="Verify your bank account before you add a nominee." href="/bank" label="Go to bank account" />

  const i = STEPS.indexOf(view.next)
  const preparing = auto && (!prepare.tried || prepare.busy)
  return (
    <Screen roomy back={me.has_about ? '/about' : '/bank'} title={TITLE[view.next] ?? 'Investor details'}>
      {/* With About you answered, the nominee is page 2 of 2 (page 1 is /about); otherwise the older four steps. */}
      {view.has_about ? (view.next === 'nominee' && <Steps total={2} current={2} />) : (i >= 0 && <Steps total={STEPS.length} current={i + 1} />)}
      {preparing && <div className="center"><Spinner /><h2>Setting up your investor account…</h2></div>}
      {auto && prepare.error && <Note kind="error">{prepare.error}</Note>}
      {/* Keyed on the pre-fill so the form starts again from new KYC data (Next can keep a page's state between visits). */}
      {view.next === 'details' && !preparing && <DetailsStep key={JSON.stringify(view.prefill)} view={view} post={post} countries={countries} />}
      {view.next === 'address' && !preparing && <AddressStep post={post} fetched={view.prefill.address} />}
      {view.next === 'nominee' && <NomineeStep post={post} />}
      {view.next === 'finish' && <FinishStep view={view} post={post} countries={countries} />}
      {view.next === 'done' && (
        <div className="center stack">
          <h2>You&apos;re ready to invest</h2>
          <p className="dim">Your investment account is set up.</p>
          <Link className="btn primary" href="/funds">Browse funds</Link>
        </div>
      )}
    </Screen>
  )
}

type Post = (step: string, json: unknown, then?: [string, unknown]) => Promise<void>

/** Shared submit state: busy flag, general error and field errors. */
function useSubmit() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  async function run(fn: () => Promise<void>) {
    setBusy(true); setError(''); setErrors({})
    try { await fn() } catch (e) {
      const f = flat(e)
      setErrors(f)
      // Field errors show under their fields; anything without a field on screen is listed here too.
      setError(Object.keys(f).length ? `Please fix: ${Object.values(f).join(' · ')}` : errorText(e))
    } finally { setBusy(false) }
  }
  return { busy, error, errors, run }
}

type Tax = { country: string; taxid_number: string }
const EMPTY_TAX: Tax = { country: '', taxid_number: '' }
const taxDone = (t: Tax) => Boolean(t.country) && t.taxid_number.trim().length >= 3

function CountrySelect({ id, label, countries, value, onChange, error, exclude = [] }: {
  id: string; label: string; countries: Option[]; value: string; onChange: (v: string) => void; error?: string; exclude?: string[]
}) {
  return <SelectField id={id} label={label} options={countries.filter((c) => !exclude.includes(c.value))} value={value} onChange={onChange} error={error} />
}

function DetailsStep({ view, post, countries }: { view: View; post: Post; countries: Option[] }) {
  const p = view.prefill
  const known = new Set(p.from_kyc)
  const countryName = (c: string) => label(countries, c)
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState<Record<string, string>>({
    email: p.email ?? '', gender: p.gender ?? '', occupation: p.occupation ?? '', income_slab: p.income_slab ?? '',
    pep_details: p.pep_details ?? 'not_applicable', source_of_wealth: '', place_of_birth: p.place_of_birth ?? '',
    country_of_birth: countries.some((c) => c.value === p.country_of_birth) ? p.country_of_birth! : 'IN',
  })
  const [taxAbroad, setTaxAbroad] = useState<'no' | 'yes'>(p.other_tax_residencies.length ? 'yes' : 'no')
  const [taxes, setTaxes] = useState<Tax[]>(p.other_tax_residencies.length ? p.other_tax_residencies.slice(0, 2) : [EMPTY_TAX])
  const [confirmed, setConfirmed] = useState(false)
  const { busy, error, errors, run } = useSubmit()
  const set = (k: string) => (x: string) => setV((s) => ({ ...s, [k]: x }))
  const setTax = (i: number, patch: Partial<Tax>) => setTaxes((l) => l.map((t, j) => (j === i ? { ...t, ...patch } : t)))
  // Ask a question only if KYC didn't answer it (or the user chose to edit). Fields with an error are always shown.
  const ask = (k: string) => editing || !known.has(k) || Boolean(errors[k])
  const askEmail = editing || !p.email || Boolean(errors.email)
  const askTax = editing || !p.tax_answered || Boolean(errors.other_tax_residencies)
  const complete = ['email', 'gender', 'occupation', 'income_slab', 'pep_details', 'source_of_wealth', 'place_of_birth', 'country_of_birth'].every((k) => v[k])
    && (taxAbroad === 'no' || taxes.every(taxDone))
  const body = () => ({ ...v, other_tax_residencies: taxAbroad === 'yes' ? taxes : [] })
  const taxLine = ['IN', ...(taxAbroad === 'yes' ? taxes.map((t) => t.country).filter(Boolean) : [])].map(countryName).join(', ')

  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); run(() => post('details', body())) }}>
      <h1>Confirm your details</h1>
      <p className="dim">These go to the fund houses with your investments. We&apos;ve filled in what we have from your KYC.</p>
      <dl className="card kv cols">
        <dt>Name</dt><dd>{p.name}</dd>
        <dt>PAN</dt><dd>{p.pan}</dd>
        <dt>Date of birth</dt><dd>{p.date_of_birth}</dd>
        <dt>Mobile</dt><dd>+91 {p.phone}</dd>
        {!askEmail && <><dt>Email</dt><dd>{v.email}</dd></>}
        {!ask('gender') && <><dt>Gender</dt><dd>{label(GENDER, v.gender)}</dd></>}
        {!ask('occupation') && <><dt>Occupation</dt><dd>{label(OCCUPATION, v.occupation)}</dd></>}
        {!ask('income_slab') && <><dt>Annual income</dt><dd>{label(INCOME, v.income_slab)}</dd></>}
        {!ask('pep_details') && <><dt>Political exposure</dt><dd>{label(PEP, v.pep_details)}</dd></>}
        {!ask('country_of_birth') && <><dt>Country of birth</dt><dd>{countryName(v.country_of_birth)}</dd></>}
        {!ask('place_of_birth') && <><dt>Place of birth</dt><dd>{v.place_of_birth}</dd></>}
        {!askTax && <><dt>Tax resident of</dt><dd>{taxLine}</dd></>}
      </dl>
      <p className="dim small">
        Name, PAN and date of birth are from your KYC; to change them, redo KYC. The mobile and email are yours and get statements and OTPs.
        {!editing && known.size > 0 && <> <button type="button" className="link" onClick={() => setEditing(true)}>Edit the other details</button></>}
      </p>

      <h2 className="section-title">{known.size ? 'A few more details' : 'About you'}</h2>
      {p.from_lookup.length > 0 && <Note>Some answers below were fetched for you. Please check them and change anything that&apos;s wrong.</Note>}
      <div className="form-grid">
        {askEmail && <TextField label="Email" type="email" value={v.email} error={errors.email} onChange={(e) => set('email')(e.target.value)} />}
        {ask('gender') && <SelectField label="Gender" options={GENDER} value={v.gender} onChange={set('gender')} error={errors.gender} />}
        {ask('occupation') && <SelectField label="Occupation" options={OCCUPATION} value={v.occupation} onChange={set('occupation')} error={errors.occupation} />}
        {ask('income_slab') && <SelectField label="Annual income" options={INCOME} value={v.income_slab} onChange={set('income_slab')} error={errors.income_slab} />}
        <SelectField label="Main source of money you invest" options={WEALTH} value={v.source_of_wealth} onChange={set('source_of_wealth')} error={errors.source_of_wealth} />
        {ask('pep_details') && <SelectField label="Political exposure" options={PEP} value={v.pep_details} onChange={set('pep_details')} error={errors.pep_details} />}
        {ask('country_of_birth') && <CountrySelect id="country_of_birth" label="Country of birth" countries={countries} value={v.country_of_birth} onChange={set('country_of_birth')} error={errors.country_of_birth} />}
        {ask('place_of_birth') && <TextField label="Place of birth (city)" value={v.place_of_birth} error={errors.place_of_birth} onChange={(e) => set('place_of_birth')(e.target.value)} />}
        {askTax && (
          <SelectField label="Tax resident of any country other than India?" options={opts([['no', 'No, only India'], ['yes', 'Yes']])} placeholder={null}
            value={taxAbroad} onChange={(x) => setTaxAbroad(x as 'no' | 'yes')} error={errors.other_tax_residencies} />
        )}
      </div>

      {askTax && taxAbroad === 'yes' && (
        <>
          <h2 className="section-title">Other tax countries</h2>
          {taxes.map((t, i) => (
            <div className="card form-grid" key={i}>
              <CountrySelect id={`tax_country_${i}`} label={`Country ${i + 1}`} countries={countries} value={t.country} onChange={(country) => setTax(i, { country })}
                exclude={['IN', ...taxes.filter((_, j) => j !== i).map((x) => x.country)]} error={errors[`other_tax_residencies.${i}.country`]} />
              <TextField label="Tax identification number (TIN)" value={t.taxid_number} error={errors[`other_tax_residencies.${i}.taxid_number`]}
                onChange={(e) => setTax(i, { taxid_number: e.target.value })} />
              {taxes.length > 1 && <div className="full"><Button type="button" onClick={() => setTaxes((l) => l.filter((_, j) => j !== i))}>Remove this country</Button></div>}
            </div>
          ))}
          {taxes.length < 2 && <Button type="button" onClick={() => setTaxes((l) => [...l, EMPTY_TAX])}>Add another country</Button>}
        </>
      )}

      <Check checked={confirmed} onChange={setConfirmed}>
        These details are correct. I understand name, PAN, date of birth, gender, occupation and birth details can&apos;t be changed once my investor profile is created.
      </Check>
      {error && <Note kind="error">{error}</Note>}
      <Button primary type="submit" loading={busy} disabled={!complete || !confirmed}>Save and continue</Button>
    </form>
  )
}

type Addr = { line1: string; line2: string; line3: string; postal_code: string }
const EMPTY_ADDR: Addr = { line1: '', line2: '', line3: '', postal_code: '' }
const addrBody = (a: Addr) => ({ line1: a.line1, postal_code: a.postal_code, ...(a.line2 ? { line2: a.line2 } : {}), ...(a.line3 ? { line3: a.line3 } : {}) })
const addrDone = (a: Addr) => a.line1.trim().length > 0 && /^[1-9]\d{5}$/.test(a.postal_code)

function AddressFields({ value, onChange, errors, prefix = '' }: { value: Addr; onChange: (a: Addr) => void; errors: Record<string, string>; prefix?: string }) {
  const set = (k: keyof Addr) => (e: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...value, [k]: k === 'postal_code' ? e.target.value.replace(/\D/g, '').slice(0, 6) : e.target.value })
  return (
    <div className="form-grid">
      <TextField label="House / flat, building" value={value.line1} error={errors[`${prefix}line1`]} onChange={set('line1')} />
      <TextField label="Street, area (optional)" value={value.line2} error={errors[`${prefix}line2`]} onChange={set('line2')} />
      <TextField label="Landmark (optional)" value={value.line3} error={errors[`${prefix}line3`]} onChange={set('line3')} />
      <TextField label="Pincode" inputMode="numeric" value={value.postal_code} error={errors[`${prefix}postal_code`]} onChange={set('postal_code')}
        hint="City and state are filled in from the pincode." />
    </div>
  )
}

function AddressStep({ post, fetched }: { post: Post; fetched: View['prefill']['address'] }) {
  // "Fetch my details" (consent boxes on /login) may have found the latest address on record; the user checks and edits it here.
  const [a, setA] = useState<Addr>(fetched ? { ...fetched, postal_code: fetched.postal_code ?? '' } : EMPTY_ADDR)
  const { busy, error, errors, run } = useSubmit()
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); run(() => post('address', addrBody(a))) }}>
      <h1>Your address</h1>
      <p className="dim">Fund houses send statements and letters here.</p>
      {fetched && <Note>We fetched this address for you. Please check it, and split it into the right lines if needed.</Note>}
      <AddressFields value={a} onChange={setA} errors={errors} />
      {error && <Note kind="error">{error}</Note>}
      <Button primary type="submit" loading={busy} disabled={!addrDone(a)}>Save and continue</Button>
    </form>
  )
}

type Contact = { same: boolean; email: string; phone: string; address: Addr }
const EMPTY_CONTACT: Contact = { same: true, email: '', phone: '', address: EMPTY_ADDR }
const contactBody = (c: Contact) => (c.same ? { same_as_mine: true } : { email: c.email, phone: c.phone, address: addrBody(c.address) })
const contactDone = (c: Contact) => c.same || (/\S+@\S+\.\S+/.test(c.email) && /^[6-9]\d{9}$/.test(c.phone) && addrDone(c.address))

function ContactFields({ who, value, onChange, errors, prefix }: { who: string; value: Contact; onChange: (c: Contact) => void; errors: Record<string, string>; prefix: string }) {
  return (
    <>
      <Check checked={value.same} onChange={(same) => onChange({ ...value, same })}>The {who} uses my email, mobile and address</Check>
      {!value.same && (
        <>
          <div className="form-grid">
            <TextField label={`${who[0].toUpperCase()}${who.slice(1)}'s email`} type="email" value={value.email} error={errors[`${prefix}email`]}
              onChange={(e) => onChange({ ...value, email: e.target.value })} />
            <TextField label={`${who[0].toUpperCase()}${who.slice(1)}'s mobile`} inputMode="numeric" value={value.phone} error={errors[`${prefix}phone`]}
              onChange={(e) => onChange({ ...value, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} />
          </div>
          <AddressFields value={value.address} onChange={(address) => onChange({ ...value, address })} errors={errors} prefix={`${prefix}address.`} />
        </>
      )}
    </>
  )
}

function ProofFields({ who, type, number, onType, onNumber, errors, prefix }: {
  who: string; type: string; number: string; onType: (v: string) => void; onNumber: (v: string) => void; errors: Record<string, string>; prefix: string
}) {
  return (
    <div className="form-grid">
      <SelectField label={`${who}'s ID proof`} options={PROOF} value={type} onChange={onType} error={errors[`${prefix}type`]} placeholder={null} />
      <TextField label={type === 'aadhaar' ? 'Last 4 digits of Aadhaar' : 'ID number'} value={number} error={errors[`${prefix}number`]}
        onChange={(e) => onNumber(type === 'aadhaar' ? e.target.value.replace(/\D/g, '').slice(0, 4) : e.target.value.toUpperCase())} />
    </div>
  )
}

function NomineeStep({ post }: { post: Post }) {
  const [mode, setMode] = useState<'add' | 'none'>('add')
  const [n, setN] = useState({ name: '', relationship: '', date_of_birth: '', proof_type: 'pan', proof_number: '' })
  const [contact, setContact] = useState<Contact>(EMPTY_CONTACT)
  const [g, setG] = useState({ name: '', proof_type: 'pan', proof_number: '' })
  const [gContact, setGContact] = useState<Contact>(EMPTY_CONTACT)
  const [declared, setDeclared] = useState(false)
  const [visibility, setVisibility] = useState('show_all_nominee_names')
  const { busy, error, errors, run } = useSubmit()
  const set = (k: keyof typeof n) => (x: string) => setN((s) => ({ ...s, [k]: x }))
  const years = n.date_of_birth ? age(n.date_of_birth) : null
  const minor = years !== null && years < 18

  function body() {
    if (mode === 'none') return { opt_out: true, consent: declared }
    const base = { name: n.name, relationship: n.relationship, date_of_birth: n.date_of_birth }
    if (!minor) return { ...base, id_proof: { type: n.proof_type, number: n.proof_number }, contact: contactBody(contact) }
    return { ...base, guardian: { name: g.name, id_proof: { type: g.proof_type, number: g.proof_number }, contact: contactBody(gContact) } }
  }
  const ready = mode === 'none' ? declared
    : n.name.trim().length > 1 && n.relationship && years !== null && years >= 0 && (minor
      ? (g.name.trim().length > 1 && g.proof_number && contactDone(gContact))
      : (n.proof_number && contactDone(contact)))

  return (
    // Saving the nominee also creates the investment account (the last step), so this is the last page of sign-up.
    <form className="stack" onSubmit={(e) => {
      e.preventDefault()
      run(() => post('nominee', body(), ['finish', mode === 'add' ? { nominations_info_visibility: visibility } : {}]))
    }}>
      <h1>Nominee</h1>
      <p className="dim">The person who receives your investments if something happens to you. You can add one nominee here (100%).</p>
      <ChoiceChips label="" options={opts([['add', 'Add a nominee'], ['none', "I don't want to add one"]])} value={mode} onChange={(x) => setMode(x as 'add' | 'none')} />
      {mode === 'none' ? (
        <Check checked={declared} onChange={setDeclared}>
          I do not wish to nominate anyone for my mutual fund investments. I understand that without a nominee, my legal heirs will have to complete additional formalities to claim the investments.
        </Check>
      ) : (
        <>
          <div className="form-grid">
            <TextField label="Nominee's full name" value={n.name} error={errors.name} maxLength={40} onChange={(e) => set('name')(e.target.value)} />
            <SelectField id="relationship" label="Relationship to you" options={RELATIONSHIP} value={n.relationship} onChange={set('relationship')} error={errors.relationship} />
            <TextField label="Nominee's date of birth" type="date" value={n.date_of_birth} error={errors.date_of_birth}
              max={new Date().toISOString().slice(0, 10)} onChange={(e) => set('date_of_birth')(e.target.value)} />
          </div>
          {years !== null && !minor && (
            <>
              <ProofFields who="Nominee" type={n.proof_type} number={n.proof_number} onType={set('proof_type')} onNumber={set('proof_number')} errors={errors} prefix="id_proof." />
              <ContactFields who="nominee" value={contact} onChange={setContact} errors={errors} prefix="contact." />
            </>
          )}
          {minor && (
            <>
              <Note>The nominee is under 18, so a guardian acts for them. The guardian can&apos;t be you: add the other parent or a legal guardian.</Note>
              <div className="form-grid">
                <TextField label="Guardian's full name" value={g.name} error={errors['guardian.name']} maxLength={35} onChange={(e) => setG((s) => ({ ...s, name: e.target.value }))} />
              </div>
              <ProofFields who="Guardian" type={g.proof_type} number={g.proof_number} errors={errors} prefix="guardian.id_proof."
                onType={(x) => setG((s) => ({ ...s, proof_type: x }))} onNumber={(x) => setG((s) => ({ ...s, proof_number: x }))} />
              <ContactFields who="guardian" value={gContact} onChange={setGContact} errors={errors} prefix="guardian.contact." />
            </>
          )}
        </>
      )}
      {mode === 'add' && (
        <div className="form-grid">
          <SelectField label="On your account statements, show" options={VISIBILITY} value={visibility} onChange={setVisibility} placeholder={null} />
        </div>
      )}
      {error && <Note kind="error">{error}</Note>}
      <Button primary type="submit" loading={busy} disabled={!ready}>Create my investment account</Button>
    </form>
  )
}

function FinishStep({ view, post, countries }: { view: View; post: Post; countries: Option[] }) {
  const countryName = (c: string) => label(countries, c)
  const { busy, error, run } = useSubmit()
  const [visibility, setVisibility] = useState('show_all_nominee_names')
  const d = view.done
  return (
    <div className="stack">
      <h1>Create your investment account</h1>
      <p className="dim">We&apos;ll set up your mutual fund account with these details. Redemptions are paid to your bank account.</p>
      <dl className="card kv cols">
        <dt>Name</dt><dd>{d.profile?.name}</dd>
        <dt>Country of birth</dt><dd>{d.profile?.country_of_birth ? countryName(d.profile.country_of_birth) : ''}</dd>
        <dt>Tax resident of</dt><dd>{(d.profile?.tax_countries.length ? d.profile.tax_countries : ['IN']).map(countryName).join(', ')}</dd>
        <dt>Mobile</dt><dd>+91 {d.phone?.number}</dd>
        <dt>Email</dt><dd>{d.email?.email}</dd>
        <dt>Address</dt><dd>{d.address ? `${d.address.line1}, ${d.address.city ?? ''} ${d.address.postal_code}` : ''}</dd>
        <dt>Nominee</dt><dd>{d.nominee ? `${d.nominee.name} (100%)` : 'None'}</dd>
        <dt>Bank</dt><dd>{(() => { const b = d.bank ?? d.app_bank; return b ? `${b.bank_name ?? ''} XXXX${b.last4}` : '' })()}</dd>
      </dl>
      {d.nominee && (
        <div className="form-grid">
          <SelectField label="On your account statements, show" options={VISIBILITY} value={visibility} onChange={setVisibility} placeholder={null} />
        </div>
      )}
      {error && <Note kind="error">{error}</Note>}
      <Button primary loading={busy} onClick={() => run(() => post('finish', d.nominee ? { nominations_info_visibility: visibility } : {}))}>
        Create investment account
      </Button>
    </div>
  )
}
