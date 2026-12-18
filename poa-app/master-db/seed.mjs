// Loads every data/<collection>.json into MongoDB.
//   npm run refs:seed        → uses MONGODB_URI and REFERENCES_DB from poa-app/.env.local (same database settings as the app)
//   MONGODB_URI=mongodb://localhost:27017 node master-db/seed.mjs
//   npm run refs:seed -- --only=ref_country   one table only (the others in MongoDB are not touched)
// For each collection: compares the data file with what is in MongoDB, row by row (matched on the file's `key`:
// api_value, or description in the tables whose docs give no API value, or ifsc_prefix for banks).
//   - unchanged row  → keeps its _id, created_at and updated_at
//   - changed row    → keeps its _id and created_at, updated_at = now
//   - new row        → created_at = updated_at = now
//   - row no longer in the file → removed
// A table with no changes is left alone. A changed table is rewritten in alphabetical order (the file's order),
// so it stays sorted in Atlas. Adds a $jsonSchema validator and a unique index on that key. Safe to rerun.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MongoClient } from 'mongodb'

const uri = process.env.MONGODB_URI
const dbName = process.env.REFERENCES_DB || 'poa_references'
if (!uri) {
  console.error('MONGODB_URI is not set. Run `npm run refs:seed` from poa-app (it reads .env.local).')
  process.exit(1)
}

const dataDir = join(dirname(fileURLToPath(import.meta.url)), 'data')
// --only=ref_country,ref_gender   load just these tables; others in MongoDB are left exactly as they are.
const only = process.argv.find((x) => x.startsWith('--only='))?.slice(7).split(',').map((n) => n.trim()).filter(Boolean)
const allFiles = readdirSync(dataDir).filter((f) => f.endsWith('.json')).sort()
const files = only ? allFiles.filter((f) => only.includes(f.replace(/\.json$/, ''))) : allFiles
if (only && files.length !== only.length) { console.error(`No data file for: ${only.filter((n) => !files.includes(`${n}.json`)).join(', ')}`); process.exit(1) }

const validator = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['description'],
    properties: {
      api_value: { bsonType: 'string', description: 'exact value POA sends or expects, unique (absent when the docs give none)' },
      description: { bsonType: 'string', description: 'display label' },
    },
  },
}

// A row's data without the fields MongoDB/seed add, with keys sorted, for comparison.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- these three are dropped on purpose
const content = ({ _id, created_at, updated_at, ...rest }) => rest
const stable = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x))

const client = new MongoClient(uri)
try {
  await client.connect()
  const db = client.db(dbName)
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name))
  console.log(`Seeding ${files.length} collections into "${dbName}"`)

  // Drop ref_* tables left over from an earlier build that no longer have a data file.
  const current = new Set(files.map((f) => f.replace(/\.json$/, '')))
  const stale = only ? [] : [...existing].filter((n) => n.startsWith('ref_') && !current.has(n)).sort() // never with --only
  for (const name of stale) await db.collection(name).drop()
  if (stale.length) console.log(`Dropped ${stale.length} old tables: ${stale.join(', ')}`)

  for (const file of files) {
    const { collection: name, key, documents } = JSON.parse(readFileSync(join(dataDir, file), 'utf8'))
    const old = existing.has(name) ? await db.collection(name).find().toArray() : []
    const byValue = new Map(old.map((d) => [d[key], d]))
    const now = new Date()
    let added = 0, changed = 0
    const rows = documents.map((d) => {
      const prev = byValue.get(d[key])
      if (!prev) { added++; return { ...d, created_at: now, updated_at: now } }
      const same = stable(content(prev)) === stable(d)
      if (!same) changed++
      return { _id: prev._id, ...d, created_at: prev.created_at ?? now, updated_at: same ? (prev.updated_at ?? now) : now }
    })
    const removed = old.filter((d) => !documents.some((x) => x[key] === d[key])).length
    const inOrder = old.map((d) => d[key]).join('|') === documents.map((d) => d[key]).join('|')

    if (existing.has(name) && !added && !changed && !removed && inOrder) {
      await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' })
      console.log(`  ${name.padEnd(30)} ${documents.length} (no changes)`)
      continue
    }
    if (existing.has(name)) await db.collection(name).drop()
    await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' })
    const col = db.collection(name)
    await col.insertMany(rows)
    await col.createIndex({ [key]: 1 }, { unique: true })
    console.log(`  ${name.padEnd(30)} ${documents.length} (${added} new, ${changed} changed, ${removed} removed)`)
  }

  // A small catalogue collection: which endpoint uses which master table.
  const catalog = files.map((file) => {
    const { collection, key, endpoints, field, source_urls, complete, note, documents } = JSON.parse(readFileSync(join(dataDir, file), 'utf8'))
    return { collection, key, field, endpoints, source_urls, complete, note, document_count: documents.length }
  })
  if (only) {
    // Only update rows in an existing catalogue; never create it from a partial seed.
    if (existing.has('_catalog')) for (const row of catalog) await db.collection('_catalog').replaceOne({ collection: row.collection }, row, { upsert: true })
  } else {
    if (existing.has('_catalog')) await db.collection('_catalog').drop()
    await db.collection('_catalog').insertMany(catalog)
  }
  if (!only || existing.has('_catalog')) console.log(`  ${'_catalog'.padEnd(30)} ${catalog.length}`)
  console.log('Done.')
} finally {
  await client.close()
}
