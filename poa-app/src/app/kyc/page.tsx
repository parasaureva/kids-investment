'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, fieldErrors, onboardingPath, useMe, usePolling, type LookupPrefill, type Lookups, type Me } from '@/lib/client'
import { Button, FetchedNote, Loading, Note, Screen, Spinner, TextField } from '@/components/ui'

const PROBLEM_TEXT: Record<string, Record<string, string>> = {
  pan: { invalid: 'This PAN is invalid or does not exist', aadhaar_not_linked: 'This PAN is not linked to Aadhaar', upstream_error: 'Could not check PAN right now' },
  name: { mismatch: "Name doesn't match the name on your PAN", upstream_error: 'Could not check the name right now' },
  date_of_birth: { mismatch: "Date of birth doesn't match your PAN", upstream_error: 'Could not check the date of birth right now' },
}

// Sign-up step 1: user tapped Invest → PAN / name / DOB / email → POST /api/kyc/start. No consent box here: the user
// agreed at login, and tapping Continue is recorded as the KYC-check consent (consents: kyc_data_consent).
// (writes users, consents, pre_verifications and calls POA POST /poa/pre_verifications), then /kyc/checking (step 2) waits for
// the result; the bank account (/bank) comes after it.
// "Fetch my details" (boxes ticked at login, src/lib/lookups.ts): this screen waits while the lookups run, asks for the
// name when the details lookup still needs one, then opens pre-filled.
const WAIT_MS = 60_000

export default function KycStart() {
  const { me } = useMe()
  const [lookups, setLookups] = useState<Lookups | null>(null)
  useEffect(() => {
    api<Lookups>('/api/lookups').then(setLookups, () => setLookups({ offer: null, customer: null, bank: null, needs_name: false, prefill: {} }))
  }, [])
  if (!me || !lookups) return <Loading />
  if (me.kyc_status === 'VERIFIED') return <VerifiedDetails me={me} />
  // Only before the first KYC check: afterwards the saved answers are what counts.
  if (me.kyc_status === 'NOT_STARTED') {
    if (isPending(lookups)) return <Fetching onDone={setLookups} />
    if (lookups.needs_name) return <NameQuestion onDone={setLookups} />
  }
  return <KycStartForm me={me} fetched={lookups.prefill.kyc} />
}

/** Coming back after the KYC check passed: read-only, because the check was made on exactly these details. */
function VerifiedDetails({ me }: { me: Me }) {
  return (
    <Screen back="/funds" title="KYC">
      <div className="stack" style={{ flex: 1 }}>
        <h1>Your PAN details</h1>
        <p className="dim">Your KYC is verified with these details, so they can&apos;t be changed.</p>
        <dl className="card kv">
          <dt>PAN</dt><dd>{me.pan}</dd>
          <dt>Name</dt><dd>{me.name}</dd>
          <dt>Date of birth</dt><dd>{me.date_of_birth}</dd>
          {me.email && <><dt>Email</dt><dd>{me.email}</dd></>}
        </dl>
        <div className="spacer" />
        <Link className="btn primary" href={onboardingPath(me)}>Continue</Link>
      </div>
    </Screen>
  )
}

const isPending = (l: Lookups) => l.customer?.status === 'pending' || l.bank?.status === 'pending'

/** Polls GET /api/lookups every 2 s (it also starts the details lookup once the bank one gives a name), up to 60 s. */
function Fetching({ onDone }: { onDone: (l: Lookups) => void }) {
  const [startedAt] = useState(() => Date.now())
  usePolling(async () => {
    const l = await api<Lookups>('/api/lookups')
    // After 60 s the user carries on; anything that arrives later still fills the next screens.
    if (!isPending(l)) { onDone(l); return true }
    if (Date.now() - startedAt > WAIT_MS) { onDone({ ...l, customer: null, bank: null, needs_name: false }); return true }
    return false
  }, 2000, true)
  return (
    <Screen back="/funds" title="KYC">
      <div className="center"><Spinner /><h2>Fetching your details…</h2><p className="dim">This usually takes a few seconds.</p></div>
    </Screen>
  )
}

/** Consented at login, but no name came from the bank lookup: the details lookup needs one. */
function NameQuestion({ onDone }: { onDone: (l: Lookups) => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState<'fetch' | 'skip' | null>(null)
  const [error, setError] = useState('')
  const [nameError, setNameError] = useState<string>()

  async function fetchDetails(e: React.FormEvent) {
    e.preventDefault()
    setBusy('fetch'); setError(''); setNameError(undefined)
    try {
      onDone(await api<Lookups>('/api/lookups/customer', { json: { name: name.trim() } }))
    } catch (err) {
      const f = fieldErrors(err).name?.[0]
      if (f) setNameError(f)
      else setError(errorText(err))
      setBusy(null)
    }
  }
  async function skip() {
    setBusy('skip')
    await api('/api/lookups/skip', { method: 'POST' }).catch(() => {})
    onDone(await api<Lookups>('/api/lookups'))
  }

  return (
    <Screen back="/funds" title="KYC">
      <form className="stack" onSubmit={fetchDetails} style={{ flex: 1 }}>
        <h1>Your name</h1>
        <p className="dim">We need your name to fetch your PAN, date of birth and address.</p>
        <TextField label="Full name as on PAN" value={name} onChange={(e) => setName(e.target.value)} error={nameError} autoComplete="name" autoFocus />
        {error && <Note kind="error">{error}</Note>}
        <div className="spacer" />
        <Button primary type="submit" loading={busy === 'fetch'} disabled={busy !== null || name.trim().length < 2}>Fetch my details</Button>
        <Button type="button" onClick={skip} loading={busy === 'skip'} disabled={busy !== null}>Fill in myself</Button>
      </form>
    </Screen>
  )
}

/** Problems from the last check (saved by /kyc/checking when PAN / name / DOB did not match), read once. */
function takeSavedProblems(): Record<string, string> {
  const saved = sessionStorage.getItem('kyc_problems') // cleared on submit (no side effects in a state initializer)
  if (!saved) return {}
  const problems = JSON.parse(saved) as Record<string, string>
  return Object.fromEntries(Object.entries(problems).map(([k, code]) => [k, PROBLEM_TEXT[k]?.[code] ?? `Check failed (${code})`]))
}

const FETCHED = 'Fetched for you. Please check it.'

function KycStartForm({ me, fetched }: { me: Me; fetched?: LookupPrefill['kyc'] }) {
  const router = useRouter()
  // What the user saved before wins; "Fetch my details" (consent boxes on /login) fills the rest.
  const [form, setForm] = useState({
    pan: fetched?.pan ?? '', name: me.name ?? fetched?.name ?? '',
    date_of_birth: me.date_of_birth ?? fetched?.date_of_birth ?? '', email: me.email ?? fetched?.email ?? '',
  })
  const [initial] = useState(form)
  /** The hint under a field that still holds the fetched value. */
  const hint = (k: keyof typeof form) => (fetched?.[k] && form[k] === fetched[k] && initial[k] === fetched[k] ? FETCHED : undefined)
  const [errors, setErrors] = useState<Record<string, string>>(takeSavedProblems)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [k]: k === 'pan' ? e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) : e.target.value })

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setErrors({})
    sessionStorage.removeItem('kyc_problems')
    try {
      await api('/api/kyc/start', { json: { ...form, email: form.email || undefined, consent: true } })
      sessionStorage.setItem('kyc_check_run', String(Date.now())) // new check → fresh checking screen
      router.push('/kyc/checking')
    } catch (err) {
      const f = fieldErrors(err)
      if (Object.keys(f).length) setErrors(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v[0]])))
      else setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen back="/funds" title="KYC">
      <form className="stack" onSubmit={submit} style={{ flex: 1 }}>
        <h1>Your PAN details</h1>
        <p className="dim">We check if you are already KYC-registered. If you are, you skip the KYC form.</p>
        {fetched && Object.values(fetched).some(Boolean) && <FetchedNote what="your PAN details" />}
        <TextField label="PAN" name="pan" value={form.pan} onChange={set('pan')} placeholder="ABCDE1234F" error={errors.pan} hint={hint('pan')} autoCapitalize="characters" />
        <TextField label="Full name (as on PAN)" name="name" value={form.name} onChange={set('name')} error={errors.name} hint={hint('name')} autoComplete="name" />
        <TextField label="Date of birth" name="date_of_birth" type="date" value={form.date_of_birth} onChange={set('date_of_birth')} error={errors.date_of_birth} hint={hint('date_of_birth')} autoComplete="bday" />
        <TextField label="Email (optional)" name="email" type="email" value={form.email} onChange={set('email')} error={errors.email} hint={hint('email')} autoComplete="email" />
        {error && <Note kind="error">{error}</Note>}
        <div className="spacer" />
        <Button primary type="submit" disabled={form.pan.length !== 10 || !form.name || !form.date_of_birth} loading={busy}>
          Continue
        </Button>
      </form>
    </Screen>
  )
}
