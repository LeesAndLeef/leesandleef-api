export interface OAuthProfile {
  id: string
  email: string
  emailVerified: boolean
  givenName?: string
  familyName?: string
  name?: string
}

export interface OAuthProvider {
  name: 'google'
  authorizeUrl(state: string): string
  exchangeCode(code: string): Promise<OAuthProfile>
}
