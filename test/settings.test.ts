import { existsSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs', () => ({ existsSync: vi.fn(), readFileSync: vi.fn() }))

const required = {
  databaseUrl: 'postgres://localhost/test',
  jwtSecret: 'a-jwt-secret-that-is-at-least-32-characters',
  cookieSecret: 'a-cookie-secret-that-is-at-least-32-characters',
}

const loadSettings = async (content?: string) => {
  vi.resetModules()
  vi.mocked(existsSync).mockReturnValue(content !== undefined)
  vi.mocked(readFileSync).mockReturnValue(content ?? '')
  return (await import('../src/config/settings.ts')).settings
}

describe('settings', () => {
  afterEach(() => {
    vi.resetAllMocks()
  })

  it('fills in defaults and treats empty optional values as missing', async () => {
    const settings = await loadSettings(JSON.stringify({ ...required, stripeSecretKey: '' }))
    expect(settings).toMatchObject({ ...required, nodeEnv: 'development', port: 3000 })
    expect(settings.corsOrigin).toEqual(['http://localhost:5173'])
    expect(settings.stripeSecretKey).toBeUndefined()
  })

  it('names the file and the required keys when the file is missing', async () => {
    await expect(loadSettings()).rejects.toThrow(/secrets\/config\.json[\s\S]*databaseUrl[\s\S]*jwtSecret/)
  })

  it('requires the payment keys in production, but not the email key', async () => {
    const production = { ...required, nodeEnv: 'production' }
    await expect(loadSettings(JSON.stringify(production))).rejects.toThrow(/stripeSecretKey is required/)

    const stripe = { stripeSecretKey: 'sk_test_key', stripeWebhookSecret: 'whsec_test' }
    const settings = await loadSettings(JSON.stringify({ ...production, ...stripe, resendApiKey: '' }))
    expect(settings.resendApiKey).toBeUndefined()
  })

  it('never shows the content of a broken file', async () => {
    const error = await loadSettings('{"jwtSecret": hidden-value').catch((reason: Error) => reason)
    expect(error).toBeInstanceOf(Error)
    expect(String(error)).toContain('is not valid JSON')
    expect(String(error)).not.toContain('hidden-value')
  })
})
