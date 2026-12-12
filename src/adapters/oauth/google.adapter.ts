import { createPublicKey, type JsonWebKey, verify } from 'node:crypto'
import { z } from 'zod'
import type { OAuthProfile, OAuthProvider } from './oauth.adapter.ts'

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com']
const CLOCK_SKEW_SECONDS = 60
const KEYS_TTL_MS = 60 * 60 * 1000

export interface GoogleOAuthOptions {
  clientId: string
  clientSecret: string
  redirectUri: string
}

type SigningKey = JsonWebKey & { kid: string }

const tokenResponse = z.object({ id_token: z.string() })
const certsResponse = z.object({ keys: z.array(z.looseObject({ kid: z.string(), kty: z.literal('RSA') })) })
const header = z.object({ alg: z.literal('RS256'), kid: z.string() })
const claims = z.object({
  iss: z.string(),
  aud: z.string(),
  exp: z.number(),
  sub: z.string().min(1),
  email: z.email(),
  email_verified: z.boolean().default(false),
  given_name: z.string().optional(),
  family_name: z.string().optional(),
  name: z.string().optional(),
})

const decodePart = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))

export function verifyIdToken(
  idToken: string,
  { clientId, keys, now = Date.now() }: { clientId: string; keys: SigningKey[]; now?: number },
): OAuthProfile {
  const [rawHeader, rawClaims, signature] = idToken.split('.')
  if (!rawHeader || !rawClaims || !signature) throw new Error('Malformed ID token')

  const { kid } = header.parse(decodePart(rawHeader))
  const jwk = keys.find((key) => key.kid === kid)
  if (!jwk) throw new Error(`Unknown ID token key ${kid}`)
  const signed = Buffer.from(`${rawHeader}.${rawClaims}`)
  if (
    !verify('RSA-SHA256', signed, createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'))
  ) {
    throw new Error('Invalid ID token signature')
  }

  const token = claims.parse(decodePart(rawClaims))
  if (!ISSUERS.includes(token.iss)) throw new Error('ID token issuer is not Google')
  if (token.aud !== clientId) throw new Error('ID token audience does not match the client id')
  if (token.exp + CLOCK_SKEW_SECONDS < now / 1000) throw new Error('ID token has expired')

  return {
    id: token.sub,
    email: token.email,
    emailVerified: token.email_verified,
    givenName: token.given_name,
    familyName: token.family_name,
    name: token.name,
  }
}

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  if (!res.ok) throw new Error(`Google answered ${res.status} for ${url}`)
  return res.json()
}

export function createGoogleOAuth({ clientId, clientSecret, redirectUri }: GoogleOAuthOptions): OAuthProvider {
  let cached: { keys: SigningKey[]; at: number } | undefined

  async function signingKeys(kid: string) {
    const fresh = cached && Date.now() - cached.at < KEYS_TTL_MS && cached.keys.some((key) => key.kid === kid)
    if (!fresh) cached = { keys: certsResponse.parse(await getJson(CERTS_URL)).keys as SigningKey[], at: Date.now() }
    return cached?.keys ?? []
  }

  return {
    name: 'google',

    authorizeUrl(state) {
      const url = new URL(AUTHORIZE_URL)
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        prompt: 'select_account',
        state,
      }).toString()
      return url.toString()
    },

    async exchangeCode(code) {
      const body = new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      })
      const { id_token } = tokenResponse.parse(await getJson(TOKEN_URL, { method: 'POST', body }))
      const { kid } = header.parse(decodePart(id_token.split('.')[0] ?? ''))
      return verifyIdToken(id_token, { clientId, keys: await signingKeys(kid) })
    },
  }
}
