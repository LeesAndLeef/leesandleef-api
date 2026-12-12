import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { COOKIE_MAX_AGE, OAUTH_STATE_COOKIE, OAUTH_STATE_MAX_AGE, SESSION_COOKIE } from '../config/constants.ts'

export async function startSession(req: FastifyRequest, reply: FastifyReply, userId: string) {
  const token = await reply.jwtSign({ sub: userId })
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: req.server.config.secureCookies,
    maxAge: COOKIE_MAX_AGE,
  })
}

export function endSession(reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, { path: '/' })
}

export async function sessionUserId(req: FastifyRequest) {
  try {
    return (await req.jwtVerify<{ sub: string }>()).sub
  } catch {
    return null
  }
}

export const hasSessionCookie = (req: FastifyRequest) => Boolean(req.cookies[SESSION_COOKIE])

export const currentUserId = (req: FastifyRequest) => req.user.sub

const oauthState = z.object({ state: z.string().min(1), returnTo: z.string() })

export type OAuthState = z.infer<typeof oauthState>

export function writeOAuthState(req: FastifyRequest, reply: FastifyReply, value: OAuthState) {
  reply.setCookie(OAUTH_STATE_COOKIE, Buffer.from(JSON.stringify(value)).toString('base64url'), {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: req.server.config.secureCookies,
    maxAge: OAUTH_STATE_MAX_AGE,
    signed: true,
  })
}

export function takeOAuthState(req: FastifyRequest, reply: FastifyReply): OAuthState | null {
  const raw = req.cookies[OAUTH_STATE_COOKIE]
  if (!raw) return null
  reply.clearCookie(OAUTH_STATE_COOKIE, { path: '/' })
  const unsigned = req.unsignCookie(raw)
  if (!unsigned.valid || !unsigned.value) return null
  try {
    const parsed = oauthState.safeParse(JSON.parse(Buffer.from(unsigned.value, 'base64url').toString('utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
