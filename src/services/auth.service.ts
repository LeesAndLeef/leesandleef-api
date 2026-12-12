import type { HumanCheck, HumanCheckInput } from '../adapters/humanCheck/humanCheck.adapter.ts'
import type { OAuthProfile } from '../adapters/oauth/oauth.adapter.ts'
import { HUMAN_CHECK_FAILED, HUMAN_CHECK_UNAVAILABLE } from '../config/constants.ts'
import type { Db } from '../db/client.ts'
import { toAccount } from '../lib/mappers.ts'
import { profileNames } from '../lib/oauth.ts'
import { hashPassword, verifyPassword } from '../lib/password.ts'
import { findUserByEmail, findUserByGoogleId, insertUser } from '../repositories/user.repository.ts'
import type { Account } from '../types/account.ts'
import type { GoogleSignIn } from '../types/deps.ts'
import { conflict, forbidden, unauthorized, unavailable } from '../utils/errors.ts'

export interface SignupInput {
  email: string
  password: string
  firstName: string
  lastName: string
  phone?: string
}

let dummyHash: Promise<string> | undefined

const normalizeEmail = (email: string) => email.trim().toLowerCase()

interface AuthDeps {
  db: Db
  humanCheck: HumanCheck
}

async function confirmHuman(humanCheck: HumanCheck, proof: HumanCheckInput) {
  const result = await humanCheck.verify(proof)
  if (result === 'unavailable') throw unavailable(HUMAN_CHECK_UNAVAILABLE)
  if (result === 'failed') throw forbidden(HUMAN_CHECK_FAILED)
}

export async function signup(
  { db, humanCheck }: AuthDeps,
  input: SignupInput,
  proof: HumanCheckInput,
): Promise<Account> {
  await confirmHuman(humanCheck, proof)
  const user = await insertUser(db, {
    email: normalizeEmail(input.email),
    passwordHash: await hashPassword(input.password),
    firstName: input.firstName,
    lastName: input.lastName,
    phone: input.phone || null,
  })
  if (user) return toAccount(user)
  const existing = await findUserByEmail(db, normalizeEmail(input.email))
  throw conflict(
    existing && !existing.passwordHash
      ? 'This email signs in with Google'
      : 'An account with this email already exists',
  )
}

export async function login(
  { db, humanCheck }: AuthDeps,
  input: { email: string; password: string },
  proof: HumanCheckInput,
): Promise<Account> {
  await confirmHuman(humanCheck, proof)
  const user = await findUserByEmail(db, normalizeEmail(input.email))
  dummyHash ??= hashPassword('not-a-real-password')
  const valid = await verifyPassword(input.password, user?.passwordHash ?? (await dummyHash))
  if (!user?.passwordHash || !valid) throw unauthorized('Email or password is incorrect')
  return toAccount(user)
}

async function findOrCreateGoogleUser(db: Db, profile: OAuthProfile) {
  return db.transaction(async (tx) => {
    const linked = await findUserByGoogleId(tx, profile.id)
    if (linked) return linked

    const email = normalizeEmail(profile.email)
    const existing = await findUserByEmail(tx, email)
    if (existing?.googleId === profile.id) return existing
    if (existing?.passwordHash) return 'password_account' as const
    if (existing) throw unauthorized('This email is linked to another Google account')

    const created = await insertUser(tx, {
      email,
      passwordHash: null,
      googleId: profile.id,
      phone: null,
      ...profileNames(profile),
    })
    return created ?? findUserByGoogleId(tx, profile.id)
  })
}

export type GoogleSignInResult = { account: Account } | { refused: 'password_account' }

export async function signInWithGoogle(
  { db, google }: { db: Db; google: GoogleSignIn },
  code: string,
): Promise<GoogleSignInResult> {
  const profile = await google.oauth.exchangeCode(code)
  if (!profile.emailVerified) throw unauthorized('Google has not verified this email')
  const user = await findOrCreateGoogleUser(db, profile)
  if (user === 'password_account') return { refused: user }
  if (!user) throw unauthorized('Could not sign in with Google')
  return { account: toAccount(user) }
}
