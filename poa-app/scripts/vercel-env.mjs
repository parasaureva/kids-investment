// Copies the env vars from .env.local into the linked Vercel project (Production), ready for a deploy.
//   node scripts/vercel-env.mjs --dry-run                          # list what would be set (no values shown)
//   node scripts/vercel-env.mjs                                    # set everything except APP_BASE_URL
//   node scripts/vercel-env.mjs --url https://<project>.vercel.app # also set APP_BASE_URL (after the first deploy)
//   node scripts/vercel-env.mjs --only APP_BASE_URL --url https://…  # just that one
// Run it from poa-app/ after `vercel link`. Changes on Vercel need a redeploy (`vercel deploy --prod`) to take effect.
//
// What it changes on the way:
//   FUNDS_TLS_CA_FILE / MFDATA_TLS_CA_FILE (paths on this Mac) → FUNDS_TLS_CA / MFDATA_TLS_CA (the certificate text)
//   APP_BASE_URL (localhost here) → --url, or left out
//   FP_SANDBOX=true is always set: the deployed site talks to FinPrim's sandbox only
import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const value = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const dryRun = flag('--dry-run')
const url = value('--url')?.replace(/\/+$/, '')
const only = value('--only')?.split(',')
const target = value('--env') ?? 'production,preview'
const bin = process.env.VERCEL_BIN || 'vercel'
const tokenArgs = process.env.VERCEL_TOKEN ? ['--token', process.env.VERCEL_TOKEN] : []

if (!existsSync('.env.local')) { console.error('Run this from poa-app/ (no .env.local here).'); process.exit(1) }
if (!dryRun && !existsSync('.vercel/project.json')) { console.error('Run `vercel link` first.'); process.exit(1) }
if (url && !/^https:\/\//.test(url)) { console.error('--url must start with https://'); process.exit(1) }

// Plain KEY=VALUE parsing (comments, blank lines, optional quotes).
const vars = {}
for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
  if (!m) continue
  let v = m[2]
  if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1)
  else v = v.replace(/\s+#.*$/, '')
  if (v !== '') vars[m[1]] = v
}

const out = {}
for (const [k, v] of Object.entries(vars)) {
  if (k.endsWith('_TLS_CA_FILE')) {
    if (!existsSync(v)) { console.error(`${k}: file not found (${v})`); process.exit(1) }
    out[k.replace(/_FILE$/, '')] = readFileSync(v, 'utf8').trim().replace(/\r?\n/g, '\\n') // the app turns \n back into newlines
    continue
  }
  if (k === 'APP_BASE_URL' || k.startsWith('VERCEL_')) continue // VERCEL_OIDC_TOKEN is written by `vercel link`, not ours
  out[k] = v
}
out.FP_SANDBOX = 'true'
if (url) out.APP_BASE_URL = url

const keys = Object.keys(out).filter((k) => !only || only.includes(k)).sort()
if (!url && (!only || only.includes('APP_BASE_URL'))) console.log('APP_BASE_URL left out: run again with --url https://<your>.vercel.app after the first deploy.\n')

for (const k of keys) {
  if (dryRun) { console.log(`  would set  ${k}  (${out[k].length} chars)`); continue }
  // --force replaces an existing value in the same environments; the value goes in on stdin (never on the command line)
  const r = spawnSync(bin, ['env', 'add', k, '--environment', target, '--force', '--yes', ...tokenArgs], { input: out[k], encoding: 'utf8' })
  if (r.status !== 0) { console.error(`  FAILED  ${k}\n${r.stderr || r.stdout}`); process.exit(1) }
  console.log(`  set  ${k}`)
}
console.log(dryRun ? '\nDry run: nothing changed.' : `\nDone: ${keys.length} variables on Vercel (${target}). Redeploy for them to apply: vercel deploy --prod`)
