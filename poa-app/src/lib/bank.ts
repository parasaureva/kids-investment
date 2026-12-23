import { ObjectId, type WithId, type Document } from 'mongodb'
import { decrypt } from './crypto'
import { userDataDb } from './db'
import { ApiError } from './http'
import { savePreVerification, type PoaPreVerification } from './kyc'
import { poa } from './poa'

// Bank accounts are verified with POA pre-verification (penny drop). POA does not store bank accounts itself,
// so `bank_account_info` is the master copy; it is sent again in /init when an order is placed.
// https://poa.cybrilla.com/docs/additional-apis/pre-verifications#bank-account-hash

/** Starts the bank check for one stored account. POST /poa/pre_verifications (name + PAN + bank_accounts). */
export async function startBankCheck(user: WithId<Document>, account: WithId<Document>, proofFileId?: string) {
  const pv = await poa<PoaPreVerification>('POST', '/poa/pre_verifications', {
    userId: user._id,
    json: {
      investor_identifier: user.pan,
      pan: { value: user.pan },
      name: { value: user.name },
      bank_accounts: [{
        value: {
          account_number: decrypt(account.account_number_encrypted),
          ifsc_code: account.ifsc_code,
          account_type: account.account_type,
          ...(proofFileId ? { bank_account_proof: proofFileId } : {}),
        },
      }],
    },
  })
  await savePreVerification(user._id, 'bank', pv, account._id)
  await (await userDataDb()).collection('bank_accounts').updateOne({ _id: account._id }, {
    $set: { pre_verification_id: pv.id, verification_status: 'pending', verification_code: null, verification_reason: null,
      ...(proofFileId ? { proof_file_id: proofFileId } : {}), updated_at: new Date() },
  })
  return pv
}

/** Polls the bank check; when verified, makes it the default account. (READY comes later, once the FinPrim investment account exists: src/lib/onboarding.ts.) */
export async function refreshBankCheck(user: WithId<Document>, account: WithId<Document>) {
  if (account.verification_status !== 'pending' || !account.pre_verification_id) return account
  const pv = await poa<PoaPreVerification>('GET', `/poa/pre_verifications/${account.pre_verification_id}`, { userId: user._id })
  await savePreVerification(user._id, 'bank', pv, account._id)
  if (pv.status !== 'completed') return account

  const result = pv.bank_accounts?.[0]
  const verified = result?.status === 'verified'
  const db = await userDataDb()
  const now = new Date()
  const makeDefault = verified && !user.default_bank_account_id
  const updated = await db.collection('bank_accounts').findOneAndUpdate({ _id: account._id }, {
    $set: {
      verification_status: verified ? 'verified' : 'failed',
      verification_code: result?.code ?? null, verification_reason: result?.reason ?? null,
      verified_at: verified ? now : null, ...(makeDefault ? { is_default: true } : {}), updated_at: now,
    },
  }, { returnDocument: 'after' })
  if (verified) {
    await (await userDataDb()).collection('users').updateOne({ _id: user._id }, {
      $set: {
        ...(makeDefault ? { default_bank_account_id: account._id } : {}),
        updated_at: now,
      },
    })
  }
  return updated!
}

export async function findOwnAccount(userId: ObjectId, id: string) {
  if (!ObjectId.isValid(id)) throw new ApiError(404, 'bank_account_not_found', 'Bank account not found')
  const _id = new ObjectId(id)
  const account = await (await userDataDb()).collection('bank_accounts').findOne({ _id, user_id: userId })
  if (!account) throw new ApiError(404, 'bank_account_not_found', 'Bank account not found')
  return account
}

/**
 * The user changed their PAN or name before KYC was verified. The ₹1 check compares the account with those, so earlier
 * checks no longer count: the accounts become `failed` (details_changed) and have to be added and verified again.
 */
export async function dropBankChecks(userId: ObjectId) {
  const db = await userDataDb()
  const now = new Date()
  await db.collection('users').updateOne({ _id: userId }, { $set: { default_bank_account_id: null, updated_at: now } })
  await db.collection('bank_accounts').updateMany({ user_id: userId, verification_status: { $in: ['verified', 'pending'] } }, {
    $set: { verification_status: 'failed', verification_code: 'details_changed', verification_reason: null, verified_at: null, is_default: false, updated_at: now },
  })
}

const NEXT: Record<string, string | null> = {
  details_changed: 'You changed your PAN details, so add and verify your bank account again',
  bank_verification_failed: 'Verification failed. Check the details or add another account',
  bank_account_proof_required: 'Upload a bank proof (cancelled cheque / statement): POST /api/bank-accounts/{id}/proof',
  low_confidence: "The account holder name doesn't match your PAN name. Add an account in your own name",
  uncertain: 'Could not confirm automatically. Upload a bank proof for manual verification',
}

export function bankView(a: WithId<Document>) {
  return {
    id: a._id.toString(), bank_name: a.bank_name ?? null, account_number: `XXXX${a.account_number_last4}`,
    ifsc_code: a.ifsc_code, account_type: a.account_type,
    verification_status: a.verification_status, verification_code: a.verification_code ?? null,
    verification_reason: a.verification_reason ?? null,
    what_to_do: a.verification_status === 'failed' ? NEXT[a.verification_code] ?? NEXT.bank_verification_failed : null,
    preferred_payment_mode: a.preferred_payment_mode ?? null,
    netbanking_supported: a.netbanking_supported ?? null, enach_supported: a.enach_supported ?? null,
    is_default: a.is_default, verified_at: a.verified_at ?? null,
  }
}
