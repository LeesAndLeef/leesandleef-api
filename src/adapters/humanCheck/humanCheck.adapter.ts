export type HumanCheckResult = 'passed' | 'failed' | 'unavailable'

export interface HumanCheckInput {
  token?: string
  remoteIp: string
}

export interface HumanCheck {
  name: 'turnstile' | 'off'
  verify(input: HumanCheckInput): Promise<HumanCheckResult>
}
