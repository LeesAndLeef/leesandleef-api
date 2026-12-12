import 'fastify'
import '@fastify/jwt'
import type { FastifyRequest } from 'fastify'
import type { Mailer } from '../adapters/email/mailer.adapter.ts'
import type { HumanCheck } from '../adapters/humanCheck/humanCheck.adapter.ts'
import type { PaymentProvider } from '../adapters/payments/payment.adapter.ts'
import type { Db } from '../db/client.ts'
import type { AppConfig, GoogleSignIn } from './deps.ts'

declare module 'fastify' {
  interface FastifyInstance {
    db: Db
    payments: PaymentProvider
    mailer: Mailer
    humanCheck: HumanCheck
    google: GoogleSignIn | null
    config: AppConfig
    authenticate: (req: FastifyRequest) => Promise<void>
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string }
    user: { sub: string }
  }
}
