// One-off (22 Dec 2026): moves the investor's own collections from poa_app to poa_user_data.
//   users, consents, lookups, pre_verifications, kyc_details
// Run setup-db first so poa_user_data has their validators and indexes:
//   node --env-file=.env.local scripts/setup-db.mjs --only=users,consents,lookups,pre_verifications,kyc_details
//   node --env-file=.env.local scripts/move-user-collections.mjs           copies, checks, then drops the poa_app copies
//   node --env-file=.env.local scripts/move-user-collections.mjs --keep    copies and checks only
// Rows keep their _id. A collection is dropped only when every one of its rows is in poa_user_data. Safe to rerun.
import { MongoClient } from 'mongodb'

const NAMES = ['users', 'consents', 'lookups', 'pre_verifications', 'kyc_details']
const keep = process.argv.includes('--keep')
const client = new MongoClient(process.env.MONGODB_URI)
await client.connect()
try {
  const from = client.db(process.env.APP_DB || 'poa_app')
  const to = client.db(process.env.USER_DATA_DB || 'poa_user_data')
  const existing = new Set((await from.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name))
  for (const name of NAMES) {
    if (!existing.has(name)) { console.log(`${name.padEnd(18)} not in poa_app (already moved)`); continue }
    const rows = await from.collection(name).find({}).toArray()
    let copied = 0
    for (const row of rows) {
      // Old test users with numbers from before the 6–9 rule (12345000xx) fail today's validator: copied as they are.
      const r = await to.collection(name).updateOne({ _id: row._id }, { $setOnInsert: row }, { upsert: true, bypassDocumentValidation: true })
      copied += r.upsertedCount
    }
    const ids = rows.map((r) => r._id)
    const there = await to.collection(name).countDocuments({ _id: { $in: ids } })
    const ok = there === rows.length
    console.log(`${name.padEnd(18)} poa_app ${String(rows.length).padStart(5)}  copied ${String(copied).padStart(5)}  in poa_user_data ${String(there).padStart(5)}  ${ok ? 'OK' : 'MISMATCH'}`)
    if (!ok) { process.exitCode = 1; continue }
    if (!keep) { await from.collection(name).drop(); console.log(`${''.padEnd(18)} dropped poa_app.${name}`) }
  }
} finally {
  await client.close()
}
