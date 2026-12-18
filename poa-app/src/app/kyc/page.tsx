'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, fieldErrors, onboardingPath, useMe, type Me } from '@/lib/client'
import { Button, Check, Loading, Note, Screen, TextField } from '@/components/ui'

const PROBLEM_TEXT: Record<string, Record<string, string>> = {
  pan: { invalid: 'This PAN is invalid or does not exist', aadhaar_not_linked: 'This PAN is not linked to Aadhaar', upstream_error: 'Could not check PAN right now' },
  name: { mismatch: "Name doesn't match the name on your PAN", upstream_error: 'Could not check the name right now' },
  date_of_birth: { mismatch: "Date of birth doesn't match your PAN", upstream_error: 'Could not check the date of birth right now' },
}

// Step 4: user tapped Invest → consent + PAN / name / DOB / email → POST /api/kyc/start
// (writes users, consents, pre_verifications and calls POA POST /poa/pre_verifications).
export default function KycStart() {
  const router = useRouter()
  const { me } = useMe()
  useEffect(() => {
    if (me?.kyc_status === 'VERIFIED') router.replace(onboardingPath(me))
  }, [me, router])
  if (!me || me.kyc_status === 'VERIFIED') return <Loading />
  return <KycStartForm me={me} />
}

/** Problems from the last check (saved by /kyc/checking when PAN / name / DOB did not match), read once. */
function takeSavedProblems(): Record<string, string> {
  const saved = sessionStorage.getItem('kyc_problems') // cleared on submit (no side effects in a state initializer)
  if (!saved) return {}
  const problems = JSON.parse(saved) as Record<string, string>
  return Object.fromEntries(Object.entries(problems).map(([k, code]) => [k, PROBLEM_TEXT[k]?.[code] ?? `Check failed (${code})`]))
}

function KycStartForm({ me }: { me: Me }) {
  const router = useRouter()
  const [form, setForm] = useState({ pan: '', name: me.name ?? '', date_of_birth: me.date_of_birth ?? '', email: me.email ?? '' })
  const [consent, setConsent] = useState(false)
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
      await api('/api/kyc/start', { json: { ...form, email: form.email || undefined, consent } })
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
        <h1>Complete your KYC</h1>
        <p className="dim">We first check if you are already KYC-registered. If you are, you skip the form.</p>
        <TextField label="PAN" name="pan" value={form.pan} onChange={set('pan')} placeholder="ABCDE1234F" error={errors.pan} autoCapitalize="characters" />
        <TextField label="Full name (as on PAN)" name="name" value={form.name} onChange={set('name')} error={errors.name} autoComplete="name" />
        <TextField label="Date of birth" name="date_of_birth" type="date" value={form.date_of_birth} onChange={set('date_of_birth')} error={errors.date_of_birth} autoComplete="bday" />
        <TextField label="Email (optional)" name="email" type="email" value={form.email} onChange={set('email')} error={errors.email} autoComplete="email" />
        <Check checked={consent} onChange={setConsent}>
          I agree and provide my consent to share my PAN, name, date of birth and contact details with Cybrilla (Point of
          Acceptance) to check my KYC status with the KRAs and, if needed, to submit my KYC.
        </Check>
        {errors.consent && <Note kind="error">{errors.consent}</Note>}
        {error && <Note kind="error">{error}</Note>}
        <div className="spacer" />
        <Button primary type="submit" disabled={!consent || form.pan.length !== 10 || !form.name || !form.date_of_birth} loading={busy}>
          Check my KYC
        </Button>
      </form>
    </Screen>
  )
}
