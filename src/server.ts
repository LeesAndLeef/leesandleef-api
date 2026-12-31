import { createResendMailer } from './adapters/email/resend.adapter.ts'
import { createTurnstileCheck } from './adapters/humanCheck/turnstile.adapter.ts'
import { createGoogleOAuth } from './adapters/oauth/google.adapter.ts'
import { createStripePayments } from './adapters/payments/stripe.adapter.ts'
import { buildApp } from './app.ts'
import { settings } from './config/settings.ts'
import { createDb } from './db/client.ts'

const { db, pool } = createDb(settings.databaseUrl)
const app = await buildApp({
  db,
  corsOrigin: settings.corsOrigin,
  config: {
    secureCookies: settings.nodeEnv === 'production',
    logEmailContent: settings.nodeEnv === 'development',
    jwtSecret: settings.jwtSecret,
    cookieSecret: settings.cookieSecret,
  },
  payments:
    settings.stripeSecretKey && settings.stripeWebhookSecret
      ? createStripePayments({ secretKey: settings.stripeSecretKey, webhookSecret: settings.stripeWebhookSecret })
      : undefined,
  mailer: settings.resendApiKey
    ? createResendMailer({ apiKey: settings.resendApiKey, from: settings.emailFrom, replyTo: settings.emailReplyTo })
    : undefined,
  humanCheck: settings.turnstileSecretKey
    ? createTurnstileCheck({ secretKey: settings.turnstileSecretKey })
    : undefined,
  google:
    settings.googleClientId && settings.googleClientSecret && settings.googleRedirectUri && settings.appUrl
      ? {
          oauth: createGoogleOAuth({
            clientId: settings.googleClientId,
            clientSecret: settings.googleClientSecret,
            redirectUri: settings.googleRedirectUri,
          }),
          appUrl: settings.appUrl,
        }
      : undefined,
  logger: settings.nodeEnv === 'development' ? { level: 'info' } : true,
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    await app.close()
    await pool.end()
    process.exit(0)
  })
}

await app.listen({ host: settings.host, port: settings.port })
