import type { OAuthProfile } from '../adapters/oauth/oauth.adapter.ts'
import { DEFAULT_RETURN_TO } from '../config/constants.ts'

export const safeReturnTo = (value: string | undefined) =>
  value?.startsWith('/') && !value.startsWith('//') && !value.includes('\\') ? value : DEFAULT_RETURN_TO

export function profileNames({ givenName, familyName, name, email }: OAuthProfile) {
  const [first = '', ...rest] = (name ?? '').trim().split(/\s+/)
  return {
    firstName: givenName?.trim() || first || email.split('@')[0] || '',
    lastName: familyName?.trim() || rest.join(' '),
  }
}

export function loginErrorUrl(appUrl: string, returnTo?: string) {
  const query = new URLSearchParams({ authError: 'google', ...(returnTo && { returnTo }) })
  return `${appUrl}/login?${query}`
}
