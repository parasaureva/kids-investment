'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { api, errorText, onboardingPath, useBrowserValue, usePolling, type Me } from '@/lib/client'
import { Button, Note, Screen, Spinner } from '@/components/ui'

type Status = { next: string; problems?: Record<string, string>; code?: string | null }

// What each final readiness code means for the investor.
// Codes: https://poa.cybrilla.com/docs/additional-apis/pre-verifications#readiness-hash
const OUTCOMES: Record<string, { title: string; text: string }> = {
  retry_later: {
    title: 'KYC registry not responding',
    text: "We couldn't reach the KYC registration agencies just now. Please check again in a few minutes.",
  },
  kyc_rejected: {
    title: 'Your earlier KYC was rejected',
    text: 'The KYC you submitted earlier was rejected by the KRA. Please contact support to fix it before investing.',
  },
  kyc_deactivated: {
    title: 'Your KYC is deactivated',
    text: 'Your KYC record has been permanently deactivated by the KRA, so investments can\'t be accepted. Please contact support.',
  },
  unknown: {
    title: "We couldn't confirm your KYC",
    text: "The KYC registry says you aren't KYC-compliant but didn't give a reason. Check that your PAN, name and date of birth are exactly as on your PAN card and try again, or contact support.",
  },
}

// Next.js keeps a screen's state between visits; keying by the check number makes every new check start fresh.
export default function KycCheckingPage() {
  const run = useBrowserValue(() => sessionStorage.getItem('kyc_check_run') ?? '0') ?? '0'
  return <KycChecking key={run} />
}

// Polls GET /api/kyc/status (→ POA GET /poa/pre_verifications/:id) every 3 s and routes on the result.
function KycChecking() {
  const router = useRouter()
  const [stop, setStop] = useState<null | { title: string; text: string; code: string | null }>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  usePolling(async () => {
    try {
      const s = await api<Status>('/api/kyc/status')
      setError('')
      switch (s.next) {
        case 'wait_for_check': return false
        // The bank account and "About you" come next either way; not compliant → then the KYC form (onboardingPath).
        case 'kyc_done':
        case 'kyc_form': router.replace(onboardingPath((await api<{ user: Me }>('/api/me')).user)); return true
        case 'wait_for_kra': router.replace('/kyc/pending'); return true
        case 'fix_details':
          sessionStorage.setItem('kyc_problems', JSON.stringify(s.problems ?? {}))
          router.replace('/kyc'); return true
        case 'retry_later': setStop({ ...OUTCOMES.retry_later, code: null }); return true
        default: {
          const code = s.code ?? 'unknown'
          setStop({ ...(OUTCOMES[code] ?? OUTCOMES.unknown), code })
          return true
        }
      }
    } catch (e) {
      setError(errorText(e))
      return false
    }
  }, 3000, !stop)

  /** Runs a fresh KYC check with the same details, then polls again. */
  async function checkAgain() {
    setBusy(true)
    setError('')
    try {
      await api('/api/kyc/recheck', { method: 'POST' })
      sessionStorage.setItem('kyc_check_run', String(Date.now()))
      setStop(null)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen back="/kyc" title="KYC">
      <div className="center">
        {!stop && <Spinner />}
        <h2>{stop ? stop.title : 'Checking your KYC…'}</h2>
        {!stop && <p className="dim">Looking up your PAN with the KYC registration agencies. This usually takes a few seconds.</p>}
        {stop && <Note kind={stop.code === null ? 'warning' : 'error'}>{stop.text}</Note>}
        {error && <Note kind="error">{error}</Note>}
        {stop && process.env.NODE_ENV !== 'production' && (
          <Note>
            Sandbox: POA only simulates test PANs. Use <code>XXXPX3751X</code> (e.g. ABCPK3751L) for an already-KYC&apos;d
            investor or <code>XXXPX3753X</code> (e.g. QRSPT3753U) for one who needs the KYC form. A real PAN returns
            <code> {stop.code ?? 'unknown'}</code> here.
          </Note>
        )}
      </div>
      {stop && (
        <div className="stack">
          <Button primary loading={busy} onClick={checkAgain}>Check again</Button>
          <Link className="btn" href="/kyc">Use different details</Link>
          <Link className="btn" href="/funds">Back to funds</Link>
        </div>
      )}
    </Screen>
  )
}
