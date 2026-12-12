import { inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { HumanCheck, HumanCheckInput, HumanCheckResult } from '../src/adapters/humanCheck/humanCheck.adapter.ts'
import { createNoHumanCheck } from '../src/adapters/humanCheck/off.adapter.ts'
import { createTurnstileCheck } from '../src/adapters/humanCheck/turnstile.adapter.ts'
import { buildApp } from '../src/app.ts'
import { createDb } from '../src/db/client.ts'
import * as t from '../src/db/schema.ts'

const url = process.env.DATABASE_URL
const config = {
  secureCookies: false,
  jwtSecret: 'test-jwt-secret-that-is-long-enough-123',
  cookieSecret: 'test-cookie-secret-that-is-long-enough',
  bank: null,
}
const person = { email: 'human-check@example.com', password: 'Olive-Oil-7', firstName: 'Ana', lastName: 'Kos' }

type Call = { url: string; init?: RequestInit }

function fakeFetch(answer: () => Promise<Response>) {
  const calls: Call[] = []
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    return answer()
  }) as typeof globalThis.fetch
  return { fetch, calls }
}

const json =
  (body: unknown, status = 200) =>
  async () =>
    Response.json(body, { status })

function stubCheck(result: HumanCheckResult) {
  const seen: HumanCheckInput[] = []
  const check: HumanCheck = {
    name: 'turnstile',
    verify: async (input) => {
      seen.push(input)
      return result
    },
  }
  return { check, seen }
}

describe('Turnstile adapter', () => {
  const secretKey = '1x0000000000000000000000000000000AA'
  const input = { token: 'token-1', remoteIp: '203.0.113.7' }

  it('passes when Cloudflare confirms the token, sending the secret, token and IP as a form', async () => {
    const { fetch, calls } = fakeFetch(json({ success: true }))
    expect(await createTurnstileCheck({ secretKey, fetch }).verify(input)).toBe('passed')
    expect(calls[0]?.url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify')
    expect(calls[0]?.init?.method).toBe('POST')
    expect(Object.fromEntries(calls[0]?.init?.body as URLSearchParams)).toEqual({
      secret: secretKey,
      response: 'token-1',
      remoteip: '203.0.113.7',
    })
  })

  it('fails when Cloudflare rejects the token, and without asking when there is none', async () => {
    const rejected = fakeFetch(json({ success: false, 'error-codes': ['timeout-or-duplicate'] }))
    expect(await createTurnstileCheck({ secretKey, fetch: rejected.fetch }).verify(input)).toBe('failed')

    const missing = fakeFetch(json({ success: true }))
    expect(await createTurnstileCheck({ secretKey, fetch: missing.fetch }).verify({ remoteIp: '203.0.113.7' })).toBe(
      'failed',
    )
    expect(missing.calls).toHaveLength(0)
  })

  it('reports Cloudflare as unavailable on an error status, an unexpected answer or a network error', async () => {
    const check = (answer: () => Promise<Response>) =>
      createTurnstileCheck({ secretKey, fetch: fakeFetch(answer).fetch })
    expect(await check(json({ error: 'down' }, 500)).verify(input)).toBe('unavailable')
    expect(await check(json({ ok: true })).verify(input)).toBe('unavailable')
    expect(
      await check(async () => {
        throw new TypeError('fetch failed')
      }).verify(input),
    ).toBe('unavailable')
  })

  it('gives up after the timeout', async () => {
    const hanging = (async (_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })) as typeof globalThis.fetch
    const started = Date.now()
    expect(await createTurnstileCheck({ secretKey, fetch: hanging, timeoutMs: 50 }).verify(input)).toBe('unavailable')
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('lets everyone through when the check is off', async () => {
    expect(await createNoHumanCheck().verify({ remoteIp: '203.0.113.7' })).toBe('passed')
  })
})

describe('Human check on login and signup, before the database', () => {
  const { db, pool } = createDb('postgres://unused@localhost:1/none')
  const failing = stubCheck('failed')
  const down = stubCheck('unavailable')
  let refusing: Awaited<ReturnType<typeof buildApp>>
  let offline: Awaited<ReturnType<typeof buildApp>>

  beforeAll(async () => {
    refusing = await buildApp({ db, corsOrigin: [], config, humanCheck: failing.check })
    offline = await buildApp({ db, corsOrigin: [], config, humanCheck: down.check })
  })

  afterAll(async () => {
    await Promise.all([refusing.close(), offline.close()])
    await pool.end()
  })

  const post = (app: typeof refusing, path: string, payload: object) =>
    app.inject({ method: 'POST', url: `/api/v1/auth/${path}`, payload })

  it('answers 403 for a missing, invalid or spent token, without looking up the account', async () => {
    for (const [path, body] of [
      ['login', { email: person.email, password: person.password }],
      ['signup', person],
      ['login', { email: person.email, password: person.password, turnstileToken: 'spent' }],
    ] as const) {
      const res = await post(refusing, path, body)
      expect(res.statusCode).toBe(403)
      expect(res.json()).toEqual({
        statusCode: 403,
        error: 'Forbidden',
        message: "We couldn't confirm you're a person. Try again.",
      })
    }
    expect(failing.seen.map((input) => input.token)).toEqual([undefined, undefined, 'spent'])
    expect(failing.seen[0]?.remoteIp).toBe('127.0.0.1')
  })

  it('answers 503 when Cloudflare can’t be reached, so the check fails closed', async () => {
    const res = await post(offline, 'login', { ...person, turnstileToken: 'token-1' })
    expect(res.statusCode).toBe(503)
    expect(res.json().message).toBe('Try again in a moment.')
  })

  it('rejects a token longer than 2048 characters', async () => {
    const res = await post(refusing, 'login', {
      email: person.email,
      password: person.password,
      turnstileToken: 'x'.repeat(2049),
    })
    expect(res.statusCode).toBe(400)
  })
})

describe.skipIf(!url)('Human check on login and signup', () => {
  const { db, pool } = createDb(url ?? '')
  const passing = stubCheck('passed')
  let app: Awaited<ReturnType<typeof buildApp>>

  beforeAll(async () => {
    await db.delete(t.users).where(inArray(t.users.email, [person.email]))
    app = await buildApp({ db, corsOrigin: [], config, humanCheck: passing.check })
  })

  afterAll(async () => {
    await db.delete(t.users).where(inArray(t.users.email, [person.email]))
    await app.close()
    await pool.end()
  })

  it('signs up and logs in once the token is confirmed', async () => {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/signup',
      payload: { ...person, turnstileToken: 'token-signup' },
    })
    expect(signup.statusCode).toBe(201)
    expect(signup.json()).not.toHaveProperty('turnstileToken')

    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: person.email, password: person.password, turnstileToken: 'token-login' },
    })
    expect(login.statusCode).toBe(200)
    expect(passing.seen.map((input) => input.token)).toEqual(['token-signup', 'token-login'])
  })
})
