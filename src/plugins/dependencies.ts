import fp from 'fastify-plugin'
import { createLogMailer } from '../adapters/email/log.adapter.ts'
import type { Mailer } from '../adapters/email/mailer.adapter.ts'
import type { HumanCheck } from '../adapters/humanCheck/humanCheck.adapter.ts'
import { createNoHumanCheck } from '../adapters/humanCheck/off.adapter.ts'
import { createFakePayments } from '../adapters/payments/fake.adapter.ts'
import type { PaymentProvider } from '../adapters/payments/payment.adapter.ts'
import type { Db } from '../db/client.ts'
import type { AppConfig, GoogleSignIn } from '../types/deps.ts'

export interface DependenciesOptions {
  db: Db
  config: AppConfig
  payments?: PaymentProvider
  mailer?: Mailer
  humanCheck?: HumanCheck
  google?: GoogleSignIn
}

export const dependencies = fp<DependenciesOptions>(
  async (app, { db, config, payments, mailer, humanCheck, google }) => {
    app.decorate('db', db)
    app.decorate('config', config)
    app.decorate('payments', payments ?? createFakePayments())
    app.decorate('mailer', mailer ?? createLogMailer(app.log, { showContent: config.logEmailContent ?? false }))
    app.decorate('humanCheck', humanCheck ?? createNoHumanCheck())
    app.decorate('google', google ?? null)
    if (!payments) app.log.warn('No stripeSecretKey: card payments are faked and succeed immediately')
    if (!mailer) app.log.warn('No resendApiKey: customers get no emails')
    if (!humanCheck) app.log.warn('No turnstileSecretKey: login and signup skip the human check')
  },
  { name: 'dependencies' },
)
