'use client'

import { useState, type ReactNode } from 'react'
import { api, errorText, fieldErrors, useTestLoginCode } from '@/lib/client'
import { ORDER_CONSENT_TEXT } from '@/lib/consent-text'
import { Button, Note, TextField } from './ui'

/** The OTP consent step of a redemption or SWP: POST {path}/otp, then POST {path}/confirm {otp}, whose answer goes to `onDone`. */
export default function OtpConfirm<T>({ path, title, button, children, onDone }: {
  path: string; title: string; button: string; children: ReactNode; onDone: (d: T) => void
}) {
  const testCode = useTestLoginCode()
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [otp, setOtp] = useState('')
  const [busy, setBusy] = useState<'otp' | 'confirm' | null>(null)
  const [error, setError] = useState('')
  const [otpError, setOtpError] = useState('')

  async function sendOtp() {
    setBusy('otp'); setError('')
    try { setSentTo((await api<{ mobile: string }>(`${path}/otp`, { method: 'POST' })).mobile) }
    catch (e) { setError(errorText(e)) } finally { setBusy(null) }
  }
  async function confirm(e: React.FormEvent) {
    e.preventDefault()
    setBusy('confirm'); setError(''); setOtpError('')
    try { onDone(await api<T>(`${path}/confirm`, { json: { otp } })) }
    catch (err) { const f = fieldErrors(err).otp?.[0]; if (f) setOtpError(f); else setError(errorText(err)) }
    finally { setBusy(null) }
  }

  return (
    <form className="card stack" onSubmit={confirm}>
      <h2>{title}</h2>
      <div className="dim small">{children}</div>
      {!sentTo ? <Button primary type="button" onClick={sendOtp} loading={busy === 'otp'}>Send OTP to confirm</Button> : (
        <>
          <div className="form-grid">
            <TextField label={`OTP sent to ${sentTo}`} inputMode="numeric" autoComplete="one-time-code" value={otp} error={otpError}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))} hint={testCode ? `Test mode: the OTP is ${testCode}.` : undefined} />
          </div>
          <p className="dim small">{ORDER_CONSENT_TEXT}</p>
          <Button primary type="submit" loading={busy === 'confirm'} disabled={otp.length !== 6}>{button}</Button>
          <button type="button" className="link small" onClick={sendOtp} disabled={busy !== null}>Send the OTP again</button>
        </>
      )}
      {error && <Note kind="error">{error}</Note>}
    </form>
  )
}
