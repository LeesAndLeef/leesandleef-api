import { randomBytes } from 'node:crypto'
import type {
  googleCallbackSchema,
  googleStartSchema,
  loginSchema,
  logoutSchema,
  providersSchema,
  sessionSchema,
  signupSchema,
} from '../dto/auth.dto.ts'
import { type GoogleAuthError, loginErrorUrl, safeReturnTo } from '../lib/oauth.ts'
import {
  endSession,
  hasSessionCookie,
  sessionUserId,
  startSession,
  takeOAuthState,
  writeOAuthState,
} from '../lib/session.ts'
import { findAccount } from '../services/account.service.ts'
import * as auth from '../services/auth.service.ts'
import type { Reply, Request } from '../types/http.ts'
import { notFound } from '../utils/errors.ts'

export async function signup(req: Request<typeof signupSchema>, reply: Reply<typeof signupSchema>) {
  const { turnstileToken, ...input } = req.body
  const account = await auth.signup(req.server, input, { token: turnstileToken, remoteIp: req.ip })
  await startSession(req, reply, account.id)
  return reply.code(201).send(account)
}

export async function login(req: Request<typeof loginSchema>, reply: Reply<typeof loginSchema>) {
  const { turnstileToken, ...input } = req.body
  const account = await auth.login(req.server, input, { token: turnstileToken, remoteIp: req.ip })
  await startSession(req, reply, account.id)
  return account
}

export async function session(req: Request<typeof sessionSchema>, reply: Reply<typeof sessionSchema>) {
  const account = await findAccount(req.server.db, await sessionUserId(req))
  if (!account && hasSessionCookie(req)) endSession(reply)
  return account
}

export async function logout(_req: Request<typeof logoutSchema>, reply: Reply<typeof logoutSchema>) {
  endSession(reply)
  return reply.code(204).send()
}

export async function providers(req: Request<typeof providersSchema>) {
  return { google: req.server.google !== null }
}

export async function googleStart(req: Request<typeof googleStartSchema>, reply: Reply<typeof googleStartSchema>) {
  const { google } = req.server
  if (!google) throw notFound('Google sign-in is not configured')
  const state = randomBytes(32).toString('base64url')
  writeOAuthState(req, reply, { state, returnTo: safeReturnTo(req.query.returnTo) })
  return reply.redirect(google.oauth.authorizeUrl(state))
}

export async function googleCallback(
  req: Request<typeof googleCallbackSchema>,
  reply: Reply<typeof googleCallbackSchema>,
) {
  const { google } = req.server
  if (!google) throw notFound('Google sign-in is not configured')
  const saved = takeOAuthState(req, reply)
  const fail = (authError?: GoogleAuthError) => reply.redirect(loginErrorUrl(google.appUrl, saved?.returnTo, authError))
  const { code, state, error } = req.query
  if (!saved || error || !code || state !== saved.state) return fail()

  try {
    const result = await auth.signInWithGoogle({ db: req.server.db, google }, code)
    if ('refused' in result) return fail('google_password')
    await startSession(req, reply, result.account.id)
    return reply.redirect(`${google.appUrl}${saved.returnTo}`)
  } catch (err) {
    req.log.warn({ err }, 'Google sign-in failed')
    return fail()
  }
}
