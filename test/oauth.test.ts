import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createGoogleOAuth, verifyIdToken } from '../src/adapters/oauth/google.adapter.ts'
import { loginErrorUrl, profileNames, safeReturnTo } from '../src/lib/oauth.ts'

describe('safeReturnTo', () => {
  it('accepts a storefront path', () => {
    expect(safeReturnTo('/x')).toBe('/x')
    expect(safeReturnTo('/checkout?step=2')).toBe('/checkout?step=2')
  })

  it('falls back to /account for anything that could leave the site', () => {
    for (const value of [undefined, '', '//evil.com', 'https://evil.com', 'evil.com', '/\\evil.com']) {
      expect(safeReturnTo(value)).toBe('/account')
    }
  })
})

describe('profileNames', () => {
  const base = { id: '1', email: 'ana.kos@example.com', emailVerified: true }

  it('uses the given and family names', () => {
    expect(profileNames({ ...base, givenName: 'Ana', familyName: 'Kos', name: 'X Y' })).toEqual({
      firstName: 'Ana',
      lastName: 'Kos',
    })
  })

  it('splits the full name when the parts are missing', () => {
    expect(profileNames({ ...base, name: 'Ana Marija Kos' })).toEqual({ firstName: 'Ana', lastName: 'Marija Kos' })
  })

  it('falls back to the email name', () => {
    expect(profileNames(base)).toEqual({ firstName: 'ana.kos', lastName: '' })
  })
})

describe('loginErrorUrl', () => {
  it('keeps returnTo when it is known', () => {
    expect(loginErrorUrl('http://shop.test', '/checkout')).toBe(
      'http://shop.test/login?authError=google&returnTo=%2Fcheckout',
    )
    expect(loginErrorUrl('http://shop.test')).toBe('http://shop.test/login?authError=google')
    expect(loginErrorUrl('http://shop.test', '/account', 'google_password')).toBe(
      'http://shop.test/login?authError=google_password&returnTo=%2Faccount',
    )
  })
})

describe('Google ID token', () => {
  const clientId = 'client-123.apps.googleusercontent.com'
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const keys = [{ ...publicKey.export({ format: 'jwk' }), kid: 'key-1' }]
  const now = Date.UTC(2026, 11, 11)
  const claims = {
    iss: 'https://accounts.google.com',
    aud: clientId,
    exp: now / 1000 + 3600,
    sub: 'google-sub-1',
    email: 'ana@example.com',
    email_verified: true,
    given_name: 'Ana',
    family_name: 'Kos',
  }

  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const token = (overrides: object = {}, kid = 'key-1') => {
    const body = `${encode({ alg: 'RS256', kid })}.${encode({ ...claims, ...overrides })}`
    return `${body}.${sign('RSA-SHA256', Buffer.from(body), privateKey).toString('base64url')}`
  }

  it('returns the profile of a valid token', () => {
    expect(verifyIdToken(token(), { clientId, keys, now })).toEqual({
      id: 'google-sub-1',
      email: 'ana@example.com',
      emailVerified: true,
      givenName: 'Ana',
      familyName: 'Kos',
      name: undefined,
    })
  })

  it('rejects a token for another client, from another issuer, expired or with an unknown key', () => {
    expect(() => verifyIdToken(token({ aud: 'other' }), { clientId, keys, now })).toThrow('audience')
    expect(() => verifyIdToken(token({ iss: 'https://evil.com' }), { clientId, keys, now })).toThrow('issuer')
    expect(() => verifyIdToken(token({ exp: now / 1000 - 120 }), { clientId, keys, now })).toThrow('expired')
    expect(() => verifyIdToken(token({}, 'key-2'), { clientId, keys, now })).toThrow('Unknown')
  })

  it('rejects a token whose claims were changed after signing', () => {
    const [header, , signature] = token().split('.')
    const forged = `${header}.${encode({ ...claims, email: 'admin@example.com' })}.${signature}`
    expect(() => verifyIdToken(forged, { clientId, keys, now })).toThrow('signature')
  })

  it('builds the authorize URL', () => {
    const google = createGoogleOAuth({ clientId, clientSecret: 'secret', redirectUri: 'http://shop.test/cb' })
    const url = new URL(google.authorizeUrl('state-1'))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: clientId,
      redirect_uri: 'http://shop.test/cb',
      response_type: 'code',
      scope: 'openid email profile',
      prompt: 'select_account',
      state: 'state-1',
    })
  })
})
