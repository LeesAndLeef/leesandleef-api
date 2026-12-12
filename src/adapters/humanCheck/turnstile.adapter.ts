import { z } from 'zod'
import type { HumanCheck } from './humanCheck.adapter.ts'

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const DEFAULT_TIMEOUT_MS = 5000

export interface TurnstileOptions {
  secretKey: string
  timeoutMs?: number
  fetch?: typeof globalThis.fetch
}

const siteverifyResponse = z.object({ success: z.boolean() })

export function createTurnstileCheck({
  secretKey,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetch = globalThis.fetch,
}: TurnstileOptions): HumanCheck {
  return {
    name: 'turnstile',

    async verify({ token, remoteIp }) {
      if (!token) return 'failed'
      try {
        const res = await fetch(SITEVERIFY_URL, {
          method: 'POST',
          body: new URLSearchParams({ secret: secretKey, response: token, remoteip: remoteIp }),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!res.ok) return 'unavailable'
        const parsed = siteverifyResponse.safeParse(await res.json())
        if (!parsed.success) return 'unavailable'
        return parsed.data.success ? 'passed' : 'failed'
      } catch {
        return 'unavailable'
      }
    },
  }
}
