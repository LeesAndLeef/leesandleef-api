import type { FastifyBaseLogger } from 'fastify'
import type { Mail, Mailer } from './mailer.adapter.ts'

interface LogMailerOptions {
  showContent: boolean
}

export function createLogMailer(log: Pick<FastifyBaseLogger, 'info'>, { showContent }: LogMailerOptions): Mailer {
  return {
    async send({ to, subject, text }: Mail) {
      if (showContent) log.info({ to, subject }, `Email not sent (no resendApiKey):\n${text}`)
      else log.info({ subject }, 'Email not sent (no resendApiKey)')
    },
  }
}
