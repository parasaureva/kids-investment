'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, fieldErrors, onboardingPath, useLookupPrefill, usePolling, useMe, type LookupPrefill, type Me } from '@/lib/client'
import { Button, ChoiceChips, DoFirst, FetchedNote, Loading, Note, Screen, Spinner, TextField } from '@/components/ui'

const POLL_LIMIT_MS = 60_000 // stop auto-checking after a minute and let the user decide

type Bank = {
  id: string; bank_name: string | null; account_number: string; verification_status: 'pending' | 'verified' | 'failed'
  verification_code: string | null; what_to_do: string | null; netbanking_supported: boolean | null; enach_supported: boolean | null
}

// Sign-up step 3, after the KYC check: POST /api/bank-accounts (→ POA penny drop via /poa/pre_verifications), then poll
// GET /api/bank-accounts/[id] until verified → About you (/about). The sandbox only simulates the ₹1 check.
export default function BankPage() {
  // "Fetch my details" (consent boxes on /login) may have found the account behind the user's UPI ID: the form starts with it.
  const prefill = useLookupPrefill()
  if (!prefill) return <Loading />
  return <BankFlow fetched={prefill.bank} />
}

const FETCHED = 'Fetched for you. Please check it.'

function BankFlow({ fetched }: { fetched?: LookupPrefill['bank'] }) {
  const router = useRouter()
  const { me, reload } = useMe()
  const [values, setValues] = useState({
    account_number: fetched?.account_number ?? '', confirm: fetched?.account_number ?? '', ifsc_code: fetched?.ifsc_code ?? '',
    account_type: fetched?.account_type ?? 'savings',
  })
  const hint = (k: 'account_number' | 'ifsc_code' | 'account_type') => (fetched?.[k] && values[k] === fetched[k] ? FETCHED : undefined)
  const confirmHint = fetched?.account_number && values.confirm === fetched.account_number ? FETCHED : undefined
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [bank, setBank] = useState<Bank | null>(null)
  // When polling started, and whether we gave up waiting (POA's check can take long; the sandbox never finishes
  // accounts that aren't test accounts ending 1193 / 1515).
  const [pollStartedAt, setPollStartedAt] = useState(0)
  const [timedOut, setTimedOut] = useState(false)
  const [checking, setChecking] = useState(false)
  const [going, setGoing] = useState(false)

  // The PAN was changed after an account was verified (POST /api/kyc/start): it has to be verified again.
  const [detailsChanged, setDetailsChanged] = useState(false)

  /** Verified: on to the next step (About you, or the KYC check when that isn't settled yet). */
  async function next() {
    setGoing(true)
    try { router.push(onboardingPath((await api<{ user: Me }>('/api/me')).user)) } catch (e) { setError(errorText(e)); setGoing(false) }
  }

  // Coming back to /bank during sign-up: show the account already added instead of an empty form. After sign-up,
  // /bank is opened from the profile to add another one, so only an account still being verified is shown.
  useEffect(() => {
    Promise.all([api<{ bank_accounts: Bank[] }>('/api/bank-accounts'), api<{ user: Me }>('/api/me')]).then(([{ bank_accounts: all }, { user }]) => {
      const pending = all.find((b) => b.verification_status === 'pending')
      const verified = user.onboarding_stage === 'READY' ? undefined : all.find((b) => b.verification_status === 'verified')
      if (verified) setBank((cur) => cur ?? verified)
      else if (pending) { setBank((cur) => cur ?? pending); setTimedOut(true) }
      setDetailsChanged(!verified && !pending && all[0]?.verification_code === 'details_changed')
    }).catch(() => {})
  }, [])

  usePolling(async () => {
    if (Date.now() - pollStartedAt > POLL_LIMIT_MS) { setTimedOut(true); return true }
    const d = await api<{ bank_account: Bank }>(`/api/bank-accounts/${bank!.id}`)
    setBank(d.bank_account)
    if (d.bank_account.verification_status === 'verified') reload()
    return d.bank_account.verification_status !== 'pending'
  }, 3000, bank?.verification_status === 'pending' && !timedOut)

  /** One manual check (from the "still verifying" screen). */
  async function checkNow() {
    if (!bank) return
    setChecking(true)
    setError('')
    try {
      const d = await api<{ bank_account: Bank }>(`/api/bank-accounts/${bank.id}`)
      setBank(d.bank_account)
      if (d.bank_account.verification_status === 'verified') reload()
    } catch (e) { setError(errorText(e)) } finally { setChecking(false) }
  }

  function startOverWithNewAccount() {
    setValues((v) => ({ ...v, account_number: '', confirm: '', ifsc_code: '' }))
    setTimedOut(false)
    setError('')
    setBank(null)
  }

  const set = (k: keyof typeof values) => (v: string) => setValues((s) => ({ ...s, [k]: v }))
  const mismatch = values.confirm.length > 0 && values.confirm !== values.account_number

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setErrors({})
    try {
      const { confirm, ...body } = values
      void confirm
      // No consent box here: agreed at login; tapping Verify is recorded as the consent (consents: bank_verification).
      const d = await api<{ bank_account: Bank }>('/api/bank-accounts', { json: { ...body, consent: true } })
      setPollStartedAt(Date.now())
      setTimedOut(false)
      setBank(d.bank_account)
    } catch (err) {
      const f = fieldErrors(err)
      if (Object.keys(f).length) setErrors(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v[0]])))
      else setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  if (!me) return <Loading />
  // The bank check sends POA the PAN and name with the account.
  if (!me.pan) return <DoFirst title="Bank account" back="/kyc" text="We check your bank account against your PAN, so enter your PAN details before this." href="/kyc" label="Go to PAN details" />

  if (bank) {
    return (
      <Screen back="/kyc" title="Bank account">
        <div className="center">
          {bank.verification_status === 'pending' && !timedOut && (
            <><Spinner /><h2>Verifying your bank account…</h2><p className="dim">We send ₹1 to {bank.account_number} to confirm it&apos;s yours. This usually takes under a minute.</p></>
          )}
          {bank.verification_status === 'pending' && timedOut && (
            <>
              <h2>Still verifying your bank account</h2>
              <p className="dim">The bank hasn&apos;t confirmed {bank.bank_name ? `${bank.bank_name} ` : ''}{bank.account_number} yet. You can check again in a little while, or add a different account.</p>
              {error && <Note kind="error">{error}</Note>}
              {process.env.NODE_ENV !== 'production' && (
                <Note>Sandbox: POA only finishes bank checks for test accounts. Use an account number ending in <code>1193</code> (verified) or <code>1515</code> (failed); any other number stays pending forever.</Note>
              )}
              <Button primary onClick={checkNow} loading={checking}>Check again</Button>
              <Button onClick={startOverWithNewAccount}>Use another account</Button>
              <Link className="btn" href="/funds">Back to funds</Link>
            </>
          )}
          {bank.verification_status === 'verified' && (
            <>
              <h2>Bank account verified</h2>
              <p className="dim">{bank.bank_name} {bank.account_number}.{me.kyc_status === 'CHECKING' || me.kyc_status === 'BLOCKED' ? ' Your KYC check still has to pass before you can invest.' : ''}</p>
              {bank.netbanking_supported === false && <Note kind="warning">This bank doesn&apos;t support netbanking for basket orders; use UPI.</Note>}
              {error && <Note kind="error">{error}</Note>}
              <Button primary onClick={next} loading={going}>Continue</Button>
              <Button onClick={startOverWithNewAccount}>Use another account</Button>
            </>
          )}
          {bank.verification_status === 'failed' && (
            <>
              <h2>Couldn&apos;t verify this account</h2>
              <Note kind="error">{bank.what_to_do ?? 'Verification failed'}</Note>
              <Button primary onClick={startOverWithNewAccount}>Try another account</Button>
            </>
          )}
        </div>
      </Screen>
    )
  }

  return (
    <Screen back="/kyc" title="Bank account">
      <form className="stack" onSubmit={submit} style={{ flex: 1 }}>
        <h1>Add your bank account</h1>
        <p className="dim">Your investments are paid from, and redemptions paid back to, this account. It must be in your name.</p>
        {detailsChanged && <Note kind="warning">You changed your PAN details, so please verify your bank account again.</Note>}
        {fetched?.account_number && <FetchedNote what="your bank account" />}
        {fetched?.account_holder_name && <p className="dim small">Account holder (from your bank): {fetched.account_holder_name}</p>}
        <TextField label="Account number" inputMode="numeric" value={values.account_number} error={errors.account_number} hint={hint('account_number')}
          onChange={(e) => set('account_number')(e.target.value.replace(/\D/g, '').slice(0, 18))} />
        <TextField label="Confirm account number" inputMode="numeric" value={values.confirm} error={mismatch ? 'Account numbers do not match' : undefined} hint={confirmHint}
          onChange={(e) => set('confirm')(e.target.value.replace(/\D/g, '').slice(0, 18))} />
        <TextField label="IFSC" value={values.ifsc_code} error={errors.ifsc_code} hint={hint('ifsc_code')} placeholder="HDFC0001234"
          onChange={(e) => set('ifsc_code')(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11))} />
        <ChoiceChips label="Account type" value={values.account_type} onChange={set('account_type')} hint={hint('account_type')}
          options={[{ value: 'savings', label: 'Savings' }, { value: 'current', label: 'Current' }]} />
        {error && <Note kind="error">{error}</Note>}
        <div className="spacer" />
        <Button primary type="submit" loading={busy}
          disabled={values.account_number.length < 9 || values.confirm !== values.account_number || values.ifsc_code.length !== 11}>
          Verify account
        </Button>
      </form>
    </Screen>
  )
}
