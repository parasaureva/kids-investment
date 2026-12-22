'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, useBrowserValue, useTestLoginCode, type Me } from '@/lib/client'
import { Button, Note, Screen } from '@/components/ui'

const LENGTH = 6
const RESEND_SECONDS = 30

// Step 2: enter / auto-fill the OTP → POST /api/auth/otp/verify (creates users + sessions rows).
// Auto-fill: iOS + Android keyboards suggest the code via autocomplete="one-time-code"; Chrome on Android can also
// read it with the WebOTP API when the SMS ends with "@<your-domain> #123456" (added when a real SMS provider is set up).
export default function VerifyOtp() {
  const router = useRouter()
  const phone = useBrowserValue(() => sessionStorage.getItem('login_phone') ?? '') ?? ''
  const [digits, setDigits] = useState<string[]>(Array(LENGTH).fill(''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [wait, setWait] = useState(RESEND_SECONDS)
  const boxes = useRef<(HTMLInputElement | null)[]>([])
  const code = digits.join('')
  const testCode = useTestLoginCode()

  useEffect(() => {
    if (!sessionStorage.getItem('login_phone')) router.replace('/login')
  }, [router])

  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait(wait - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

  // WebOTP (Android Chrome): fills the boxes when the SMS arrives, if the browser supports it.
  useEffect(() => {
    if (!('OTPCredential' in window)) return
    const ac = new AbortController()
    navigator.credentials
      .get({ otp: { transport: ['sms'] }, signal: ac.signal } as CredentialRequestOptions)
      .then((cred) => { const c = (cred as unknown as { code?: string })?.code; if (c) fill(c) })
      .catch(() => {})
    return () => ac.abort()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function verify(value = code) {
    if (value.length !== LENGTH) return
    setBusy(true)
    setError('')
    try {
      const consents = JSON.parse(sessionStorage.getItem('login_consents') ?? '{}') as { customer?: boolean; bank?: boolean }
      await api<{ user: Me }>('/api/auth/otp/verify', {
        json: { phone, otp: value, customer_consent: Boolean(consents.customer), bank_consent: Boolean(consents.bank) },
      })
      sessionStorage.removeItem('login_phone')
      sessionStorage.removeItem('login_consents')
      router.replace('/funds') // everyone lands on the fund list; KYC / bank are asked for only when they tap Invest
    } catch (e) {
      setError(errorText(e))
      setDigits(Array(LENGTH).fill(''))
      boxes.current[0]?.focus()
    } finally {
      setBusy(false)
    }
  }

  /** Puts digits in the boxes; submits automatically once all 6 are there. */
  function fill(next: string[] | string) {
    const arr = typeof next === 'string' ? next.slice(0, LENGTH).split('') : next
    const full = [...arr, ...Array(LENGTH - arr.length).fill('')].slice(0, LENGTH)
    setDigits(full)
    const joined = full.join('')
    if (joined.length === LENGTH && !busy) verify(joined)
  }

  function setAt(i: number, raw: string) {
    const clean = raw.replace(/\D/g, '')
    if (clean.length > 1) { // pasted or auto-filled the whole code
      fill(clean)
      boxes.current[Math.min(clean.length, LENGTH - 1)]?.focus()
      return
    }
    const next = [...digits]
    next[i] = clean
    fill(next)
    if (clean && i < LENGTH - 1) boxes.current[i + 1]?.focus()
  }

  async function resend() {
    setError('')
    setInfo('')
    try {
      await api('/api/auth/otp/send', { json: { phone } })
      setWait(RESEND_SECONDS)
      setInfo('New OTP sent')
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <Screen back="/login">
      <h1>Enter OTP</h1>
      <p className="dim">Sent to +91 {phone}. <button className="btn small" style={{ display: 'inline', border: 0, padding: 0 }} onClick={() => router.push('/login')}>Change</button></p>
      <div className="otp">
        {digits.map((d, i) => (
          <input
            key={i} ref={(el) => { boxes.current[i] = el }} value={d} inputMode="numeric"
            autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={i === 0 ? LENGTH : 1} autoFocus={i === 0}
            aria-label={`Digit ${i + 1}`}
            onChange={(e) => setAt(i, e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Backspace' && !d && i > 0) boxes.current[i - 1]?.focus() }}
          />
        ))}
      </div>
      {error && <Note kind="error">{error}</Note>}
      {info && <Note kind="success">{info}</Note>}
      {testCode ? (
        <Note kind="warning">
          <strong>Test mode:</strong> no SMS is sent. The OTP is <strong>{testCode}</strong>.{' '}
          <button type="button" className="btn small" style={{ display: 'inline', border: 0, padding: 0 }} onClick={() => fill(testCode)}>Use it</button>
        </Note>
      ) : process.env.NODE_ENV !== 'production' && (
        <Note>Test mode: no SMS is sent. The OTP is printed in the terminal running <code>npm run dev</code>.</Note>
      )}
      <p className="dim small">
        {wait > 0 ? `Resend OTP in ${wait}s` : <button className="btn small" onClick={resend}>Resend OTP</button>}
      </p>
      <div className="spacer" />
      <Button primary disabled={code.length !== LENGTH} loading={busy} onClick={() => verify()}>Verify</Button>
    </Screen>
  )
}
