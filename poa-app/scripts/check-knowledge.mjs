// Checks the Knowledge tab (/knowledge) against the code: npm run docs:check
//   1. every route file (src/app/**/route.ts) and each method it exports has an e('METHOD', '/path', …) in src/lib/knowledge/api.ts,
//      and every entry there still has a route
//   2. every env variable the code reads (env('X'), envOr('X'), process.env.X, process.env['X']) has a v('X', …) in env.ts
// Exits 1 when something is missing, so it can run in CI.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const app = join(root, 'src/app')

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

// ── Routes ──
const routes = new Set()
for (const file of walk(app).filter((f) => /\/route\.tsx?$/.test(f))) {
  const path = '/' + relative(app, file).split(sep).slice(0, -1).filter((s) => !/^\(.*\)$/.test(s)).join('/')
  const src = readFileSync(file, 'utf8')
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)) routes.add(`${m[1]} ${path}`)
}
const documented = new Set()
for (const m of readFileSync(join(root, 'src/lib/knowledge/api.ts'), 'utf8').matchAll(/\be\('(GET|POST|PUT|PATCH|DELETE)',\s*'([^']+)'/g)) documented.add(`${m[1]} ${m[2]}`)

const missingRoutes = [...routes].filter((r) => !documented.has(r)).sort()
const goneRoutes = [...documented].filter((r) => !routes.has(r)).sort()

// ── Env ──
const read = new Set()
const code = [...walk(join(root, 'src')), ...walk(join(root, 'scripts'))].filter((f) => /\.(m?[jt]sx?)$/.test(f) && !f.includes(`${sep}knowledge${sep}`))
for (const file of code) {
  const src = readFileSync(file, 'utf8')
  for (const re of [/\benv(?:Or)?\(\s*'([A-Z][A-Z0-9_]+)'/g, /process\.env\.([A-Z][A-Z0-9_]+)/g, /process\.env\[\s*'([A-Z][A-Z0-9_]+)'\s*\]/g]) {
    for (const m of src.matchAll(re)) read.add(m[1])
  }
  // src/lib/db.ts: tlsWith('FUNDS_TLS_CA_FILE') reads that path, or FUNDS_TLS_CA (the certificate text)
  for (const m of src.matchAll(/tlsWith\(\s*'([A-Z0-9_]+)_FILE'/g)) { read.add(`${m[1]}_FILE`); read.add(m[1]) }
}
// Keys the ONDC key script writes into .env.local
for (const m of readFileSync(join(root, 'scripts/ondc-keys.mjs'), 'utf8').matchAll(/\b(ONDC_[A-Z_]+)\b/g)) read.add(m[1])
const envSrc = readFileSync(join(root, 'src/lib/knowledge/env.ts'), 'utf8')
const envDoc = new Set([...envSrc.matchAll(/\bv\('([A-Z][A-Z0-9_]+)'|\balt: '([A-Z][A-Z0-9_]+)'/g)].map((m) => m[1] ?? m[2]))
// NOT_LISTED in env.ts: read by the code, but nothing to set (defaults, set by Vercel, script-only)
const notListed = new Set([...(envSrc.split('export const NOT_LISTED')[1] ?? '').matchAll(/^\s+([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1]))
const ignore = new Set(['VERCEL_OIDC_TOKEN', ...notListed]) // VERCEL_OIDC_TOKEN: set by Vercel itself, never read by the app
const missingEnv = [...read].filter((n) => !envDoc.has(n) && !ignore.has(n)).sort()
const unusedEnv = [...envDoc, ...notListed].filter((n) => !read.has(n)).sort()

// ── Report ──
const list = (title, items) => items.length && console.log(`\n${title} (${items.length}):\n  ${items.join('\n  ')}`)
console.log(`Routes: ${routes.size} methods in the code, ${documented.size} documented. Env: ${read.size} read by the code, ${envDoc.size} documented.`)
list('Routes with no entry in src/lib/knowledge/api.ts', missingRoutes)
list('Entries in api.ts whose route is gone', goneRoutes)
list('Env variables with no entry in src/lib/knowledge/env.ts', missingEnv)
list('Env entries the code no longer reads (check, then remove)', unusedEnv)
const bad = missingRoutes.length + goneRoutes.length + missingEnv.length
console.log(bad ? `\n✗ ${bad} to fix` : '\n✓ Knowledge tab matches the code')
process.exit(bad ? 1 : 0)
