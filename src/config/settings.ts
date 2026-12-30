import { z } from 'zod'
import { CONFIG_FILE, readConfigFile } from './configFile.ts'

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional())

const schema = z
  .object({
    nodeEnv: z.enum(['development', 'test', 'production']).default('development'),
    databaseUrl: z.url(),
    host: z.string().default('0.0.0.0'),
    port: z.coerce.number().int().positive().default(3000),
    corsOrigin: z
      .string()
      .default('http://localhost:5173')
      .transform((value) => value.split(',').map((origin) => origin.trim())),
    jwtSecret: z.string().min(32),
    cookieSecret: z.string().min(32),
    stripeSecretKey: optional(z.string().startsWith('sk_')),
    stripeWebhookSecret: optional(z.string().startsWith('whsec_')),
    resendApiKey: optional(z.string().startsWith('re_')),
    emailFrom: z.string().default('Lees & Leaf <orders@leesandleaf.test>'),
    emailReplyTo: optional(z.email()),
    turnstileSecretKey: optional(z.string()),
    googleClientId: optional(z.string()),
    googleClientSecret: optional(z.string()),
    googleRedirectUri: optional(z.url()),
    appUrl: optional(z.url().transform((url) => url.replace(/\/+$/, ''))),
  })
  .superRefine((config, ctx) => {
    const require = (key: keyof typeof config, reason: string) => {
      if (!config[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required ${reason}` })
    }
    if (config.stripeSecretKey) require('stripeWebhookSecret', 'when stripeSecretKey is set')
    if (config.googleClientId) {
      for (const key of ['googleClientSecret', 'googleRedirectUri', 'appUrl'] as const) {
        require(key, 'when googleClientId is set')
      }
    }
    if (config.nodeEnv === 'production') require('stripeSecretKey', 'in production')
  })

function parseSettings(config: Record<string, unknown>) {
  const result = schema.safeParse(config)
  if (result.success) return result.data
  throw new Error(
    `Missing or invalid settings in ${CONFIG_FILE}, see "Config" in the README:\n${z.prettifyError(result.error)}`,
  )
}

export const settings = parseSettings(readConfigFile())

export type Settings = typeof settings
