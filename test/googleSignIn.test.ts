import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { OAuthProfile, OAuthProvider } from '../src/adapters/oauth/oauth.adapter.ts'
import { buildApp } from '../src/app.ts'
import { createDb } from '../src/db/client.ts'
import * as t from '../src/db/schema.ts'

const url = process.env.DATABASE_URL
const appUrl = 'http://shop.test'
const config = {
  secureCookies: false,
  jwtSecret: 'test-jwt-secret-that-is-long-enough-123',
  cookieSecret: 'test-cookie-secret-that-is-long-enough',
  bank: null,
}
const newEmail = 'google-new@example.com'
const linkEmail = 'google-link@example.com'
const password = 'Olive-Oil-7'

const profiles: Record<string, OAuthProfile> = {
  fresh: { id: 'g-new', email: 'Google-New@Example.com', emailVerified: true, givenName: 'Ana', familyName: 'Kos' },
  again: { id: 'g-new', email: 'renamed@example.com', emailVerified: true, givenName: 'Ana', familyName: 'Kos' },
  link: { id: 'g-link', email: 'GOOGLE-LINK@example.com', emailVerified: true, name: 'Ivo Horvat' },
  unverified: { id: 'g-unverified', email: 'unverified@example.com', emailVerified: false, name: 'No Body' },
  twice: { id: 'g-twice', email: 'google-twice@example.com', emailVerified: true, givenName: 'Mia', familyName: 'Rus' },
}

const SIMULTANEOUS = 6
let waiting: (() => void)[] = []

const allArrived = () =>
  new Promise<void>((resolve) => {
    waiting.push(resolve)
    if (waiting.length < SIMULTANEOUS) return
    for (const release of waiting) release()
    waiting = []
  })

const oauth: OAuthProvider = {
  name: 'google',
  authorizeUrl: (state) => `https://google.test/auth?state=${state}`,
  exchangeCode: async (code) => {
    const profile = profiles[code]
    if (!profile) throw new Error('invalid_grant')
    if (code === 'twice') await allArrived()
    return profile
  },
}

type App = Awaited<ReturnType<typeof buildApp>>

const cookieHeader = (cookies: { name: string; value: string }[]) =>
  cookies.map(({ name, value }) => `${name}=${value}`).join('; ')

async function startGoogle(app: App, returnTo?: string) {
  const query = returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ''
  const res = await app.inject({ method: 'GET', url: `/api/v1/auth/google${query}` })
  const state = new URL(res.headers.location as string).searchParams.get('state') ?? ''
  const cookie = res.cookies.find((c) => c.name === 'oauth_state')
  return { res, state, cookie: cookie ? cookieHeader([cookie]) : '' }
}

async function callback(app: App, query: Record<string, string>, cookie: string) {
  const search = new URLSearchParams(query)
  return app.inject({ method: 'GET', url: `/api/v1/auth/google/callback?${search}`, headers: { cookie } })
}

async function signIn(app: App, code: string, returnTo?: string) {
  const { state, cookie } = await startGoogle(app, returnTo)
  return callback(app, { code, state }, cookie)
}

const sessionOf = (res: { cookies: { name: string; value: string }[] }) =>
  cookieHeader(res.cookies.filter((c) => c.name === 'session' && c.value))

describe('Google sign-in without a database', () => {
  const { db, pool } = createDb(url ?? 'postgres://unused@localhost:1/none')
  let withGoogle: App
  let without: App

  beforeAll(async () => {
    withGoogle = await buildApp({ db, corsOrigin: [], config, google: { oauth, appUrl } })
    without = await buildApp({ db, corsOrigin: [], config })
  })

  afterAll(async () => {
    await Promise.all([withGoogle.close(), without.close()])
    await pool.end()
  })

  it('lists Google as a provider only when it is configured', async () => {
    expect((await withGoogle.inject({ method: 'GET', url: '/api/v1/auth/providers' })).json()).toEqual({ google: true })
    expect((await without.inject({ method: 'GET', url: '/api/v1/auth/providers' })).json()).toEqual({ google: false })
  })

  it('answers 404 when Google is not configured', async () => {
    expect((await without.inject({ method: 'GET', url: '/api/v1/auth/google' })).statusCode).toBe(404)
  })

  it('redirects to Google with a state kept in a signed, short-lived cookie', async () => {
    const { res, state } = await startGoogle(withGoogle, '/checkout')
    expect(res.statusCode).toBe(302)
    expect(res.headers.location).toBe(`https://google.test/auth?state=${state}`)
    expect(state.length).toBeGreaterThan(30)
    const cookie = res.cookies.find((c) => c.name === 'oauth_state')
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 600 })
  })

  it('sends the customer back to the login page when the state is wrong or missing, or they cancelled', async () => {
    const loginError = `${appUrl}/login?authError=google&returnTo=%2Fcheckout`
    const { state, cookie } = await startGoogle(withGoogle, '/checkout')

    const mismatch = await callback(withGoogle, { code: 'fresh', state: 'forged' }, cookie)
    expect(mismatch.statusCode).toBe(302)
    expect(mismatch.headers.location).toBe(loginError)

    const cancelled = await callback(withGoogle, { error: 'access_denied', state }, cookie)
    expect(cancelled.headers.location).toBe(loginError)

    const noCookie = await callback(withGoogle, { code: 'fresh', state }, '')
    expect(noCookie.headers.location).toBe(`${appUrl}/login?authError=google`)

    const tampered = await callback(withGoogle, { code: 'fresh', state }, `${cookie}x`)
    expect(tampered.headers.location).toBe(`${appUrl}/login?authError=google`)
  })

  it('ignores an unsafe returnTo', async () => {
    const { cookie } = await startGoogle(withGoogle, '//evil.com')
    const res = await callback(withGoogle, { error: 'access_denied' }, cookie)
    expect(res.headers.location).toBe(`${appUrl}/login?authError=google&returnTo=%2Faccount`)
  })
})

describe.skipIf(!url)('Google sign-in', () => {
  const { db, pool } = createDb(url ?? '')
  const emails = [newEmail, linkEmail, 'renamed@example.com', 'unverified@example.com', 'google-twice@example.com']
  let app: App

  const userByEmail = async (email: string) => (await db.select().from(t.users).where(eq(t.users.email, email)))[0]

  beforeAll(async () => {
    await db.delete(t.users).where(inArray(t.users.email, emails))
    app = await buildApp({ db, corsOrigin: [], config, google: { oauth, appUrl } })
  })

  afterAll(async () => {
    await db.delete(t.users).where(inArray(t.users.email, emails))
    await app.close()
    await pool.end()
  })

  it('creates an account without a password and logs in', async () => {
    const res = await signIn(app, 'fresh', '/checkout')
    expect(res.statusCode).toBe(302)
    expect(res.headers.location).toBe(`${appUrl}/checkout`)
    const session = sessionOf(res)
    expect(session).not.toBe('')

    const user = await userByEmail(newEmail)
    expect(user).toMatchObject({
      googleId: 'g-new',
      passwordHash: null,
      firstName: 'Ana',
      lastName: 'Kos',
      phone: null,
    })

    const current = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie: session } })
    expect(current.json()).toMatchObject({ id: user?.id, email: newEmail })
    expect(current.json()).not.toHaveProperty('googleId')
  })

  it('finds the account by Google id on the next sign-in, even after an email change at Google', async () => {
    const before = await userByEmail(newEmail)
    const res = await signIn(app, 'again')
    expect(res.headers.location).toBe(`${appUrl}/account`)
    const current = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/session',
      headers: { cookie: sessionOf(res) },
    })
    expect(current.json().id).toBe(before?.id)
    expect(await userByEmail('renamed@example.com')).toBeUndefined()
  })

  it('refuses a password login and a new signup for a Google-only account without revealing more', async () => {
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: newEmail, password },
    })
    expect(login.statusCode).toBe(401)
    expect(login.json().message).toBe('Email or password is incorrect')

    const signup = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { email: newEmail, password, firstName: 'Ana', lastName: 'Kos' },
    })
    expect(signup.statusCode).toBe(409)
    expect(signup.json().message).toBe('This email signs in with Google')
  })

  it('never links Google to an account with a password, whose email nobody has verified', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { email: linkEmail, password, firstName: 'Ivo', lastName: 'Horvat' },
    })
    const res = await signIn(app, 'link', '/checkout')
    expect(res.statusCode).toBe(302)
    expect(res.headers.location).toBe(`${appUrl}/login?authError=google_password&returnTo=%2Fcheckout`)
    expect(sessionOf(res)).toBe('')

    const user = await userByEmail(linkEmail)
    expect(user?.googleId).toBeNull()
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: linkEmail, password },
    })
    expect(login.statusCode).toBe(200)
  })

  it('signs in every tab when a new customer finishes Google sign-in several times at once', async () => {
    const results = await Promise.all(Array.from({ length: SIMULTANEOUS }, () => signIn(app, 'twice')))
    for (const res of results) {
      expect(res.headers.location).toBe(`${appUrl}/account`)
      expect(sessionOf(res)).not.toBe('')
    }
    const rows = await db.select().from(t.users).where(eq(t.users.googleId, 'g-twice'))
    expect(rows).toHaveLength(1)
  })

  it('refuses an email Google has not verified, and a code Google rejects', async () => {
    const unverified = await signIn(app, 'unverified')
    expect(unverified.headers.location).toBe(`${appUrl}/login?authError=google&returnTo=%2Faccount`)
    expect(sessionOf(unverified)).toBe('')
    expect(await userByEmail('unverified@example.com')).toBeUndefined()

    const badCode = await signIn(app, 'expired-code')
    expect(badCode.headers.location).toBe(`${appUrl}/login?authError=google&returnTo=%2Faccount`)
  })
})
