'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, fieldErrors, useTestLoginCode } from '@/lib/client'
import { Button, Check, Note, Screen } from '@/components/ui'

// Step 1: mobile number → POST /api/auth/otp/send (writes otp_requests).
// The two "Fetch my details" boxes (Cybrilla Lookup APIs, src/lib/lookups.ts): separate, exact texts, unticked by default.
// They're sent with the OTP; for a new user the lookups start once the number is verified.
const CUSTOMER_CONSENT = 'I allow Aureva Wealth to fetch my demographic details using my phone number and name from the credit bureau via Cybrilla and its partners.'
const BANK_CONSENT = 'I allow Aureva Wealth to fetch my bank account details using my phone number via Cybrilla and its partners.'

export default function Login() {
  const router = useRouter()
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [customer, setCustomer] = useState(false)
  const [bank, setBank] = useState(false)
  const testCode = useTestLoginCode()
  // Indian mobile numbers only: 10 digits starting with 6, 7, 8 or 9.
  const valid = /^[6-9]\d{9}$/.test(phone)
  const badStart = phone.length > 0 && !/^[6-9]/.test(phone)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/auth/otp/send', { json: { phone } })
      sessionStorage.setItem('login_phone', phone)
      sessionStorage.setItem('login_consents', JSON.stringify({ customer, bank }))
      router.push('/login/verify')
    } catch (err) {
      setError(fieldErrors(err).phone?.[0] ?? errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen back="/">
      <form className="stack" onSubmit={submit} style={{ flex: 1 }}>
        <h1>Mobile number</h1>
        <p className="dim">We&apos;ll send an OTP to verify. Use the number linked to your Aadhaar — it&apos;s used again for KYC.</p>
        <div className="prefix-input">
          <span>+91</span>
          <input
            className="input" inputMode="numeric" autoComplete="tel-national" placeholder="10-digit mobile number"
            maxLength={10} value={phone} autoFocus
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
          />
        </div>
        <p className="dim small">Fill in your details faster (optional):</p>
        <Check checked={customer} onChange={setCustomer}>{CUSTOMER_CONSENT}</Check>
        <Check checked={bank} onChange={setBank}>{BANK_CONSENT}</Check>
        {testCode && (
          <Note kind="warning">
            <strong>Test mode:</strong> any mobile number starting with 6–9 works and no SMS is sent. The OTP is <strong>{testCode}</strong>.
          </Note>
        )}
        {badStart && <Note kind="error">Mobile numbers start with 6, 7, 8 or 9.</Note>}
        {error && <Note kind="error">{error}</Note>}
        <div className="spacer" />
        <Button primary type="submit" disabled={!valid} loading={busy}>Get OTP</Button>
      </form>
    </Screen>
  )
}
