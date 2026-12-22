'use client'

import { useState } from 'react'
import { api, errorText } from '@/lib/client'
import { Button, Note, Screen, TextField } from '@/components/ui'

// Sign-in for Admin and Knowledge on the deployed sandbox site: CONSOLE_EMAIL + CONSOLE_PASSWORD
// (src/lib/console-auth.ts → POST /api/admin/login). src/proxy.ts sends signed-out visitors here with ?next=.
/** Only paths on this site (no "//evil.com"), so the sign-in can't be used to send someone elsewhere. */
const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/admin')

export default function ConsoleLogin() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/admin/login', { json: { email, password } })
      // A full page load, so the proxy sees the new cookie.
      window.location.href = safeNext(new URLSearchParams(window.location.search).get('next'))
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <Screen nav title="Admin sign-in">
      <form className="stack" onSubmit={submit} style={{ maxWidth: 420, width: '100%', margin: '0 auto' }}>
        <h1>Sign in</h1>
        <p className="dim">For Admin and Knowledge on the sandbox site.</p>
        <TextField label="Email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoFocus />
        <TextField label="Password" name="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        {error && <Note kind="error">{error}</Note>}
        <Button primary type="submit" loading={busy} disabled={!email.trim() || !password}>Sign in</Button>
      </form>
    </Screen>
  )
}
