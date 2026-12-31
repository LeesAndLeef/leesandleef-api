import { describe, expect, it, vi } from 'vitest'
import { createLogMailer } from '../src/adapters/email/log.adapter.ts'

const mail = {
  to: 'ana@example.com',
  subject: 'Order LL-TEST1',
  html: '<p>Ana Horvat, Main 1, Vienna</p>',
  text: 'Ana Horvat, Main 1, Vienna',
}

async function loggedBy(showContent: boolean) {
  const info = vi.fn()
  await createLogMailer({ info }, { showContent }).send(mail)
  return JSON.stringify(info.mock.calls)
}

describe('createLogMailer', () => {
  it('keeps the recipient and the text out of the log', async () => {
    const logged = await loggedBy(false)
    expect(logged).toContain(mail.subject)
    expect(logged).not.toContain(mail.to)
    expect(logged).not.toContain(mail.text)
  })

  it('logs the whole email when content is shown', async () => {
    const logged = await loggedBy(true)
    expect(logged).toContain(mail.to)
    expect(logged).toContain(mail.text)
  })
})
