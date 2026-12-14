import { eq, inArray } from 'drizzle-orm'
import Stripe from 'stripe'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Mail } from '../src/adapters/email/mailer.adapter.ts'
import type { PaymentProvider, PaymentStatus } from '../src/adapters/payments/payment.adapter.ts'
import { createStripePayments } from '../src/adapters/payments/stripe.adapter.ts'
import { buildApp } from '../src/app.ts'
import { createDb } from '../src/db/client.ts'
import * as t from '../src/db/schema.ts'

const url = process.env.DATABASE_URL
const webhookSecret = 'whsec_test_secret'
const buyer = { email: 'buyer@example.com', password: 'Correct-Horse-9', firstName: 'Test', lastName: 'Buyer' }
const other = { ...buyer, email: 'other@example.com' }
const shopper = { ...buyer, email: 'shopper@example.com' }
const emails = [buyer.email, other.email, shopper.email]
const teran = 'teran-crvena-zemlja-2023'
const address = { street: 'Ulica 1', postcode: '52100', city: 'Pula', country: 'Croatia' }

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'

function browser(app: () => Awaited<ReturnType<typeof buildApp>>) {
  const jar = new Map<string, string>()
  const request = async (method: Method, url: string, payload?: object) => {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
    const res = await app().inject({ method, url, payload, headers: { cookie } })
    for (const set of res.cookies) {
      if (set.maxAge === 0 || (set.expires && set.expires.getTime() <= Date.now())) jar.delete(set.name)
      else jar.set(set.name, set.value)
    }
    return res
  }
  return { request, jar }
}

describe.skipIf(!url)('accounts and checkout', () => {
  const { db, pool } = createDb(url ?? '')
  const sent: Mail[] = []
  const stripe = createStripePayments({ secretKey: 'sk_test_unused', webhookSecret })
  const intents = new Map<string, { status: PaymentStatus; amountCents: number }>()
  const created: string[] = []
  const cancelled: string[] = []
  const payments: PaymentProvider = {
    ...stripe,
    createPayment: async ({ orderId, replaces }) => {
      const id = replaces ? `pi_${orderId}_${created.length}` : `pi_${orderId}`
      created.push(id)
      intents.set(id, { status: 'pending', amountCents: 0 })
      return { id, clientSecret: `secret_${id}`, status: 'pending' }
    },
    retrievePayment: async (id) => ({
      id,
      clientSecret: `secret_${id}`,
      ...(intents.get(id) ?? { status: 'pending', amountCents: 0 }),
    }),
    cancelPayment: async (id) => {
      const intent = intents.get(id)
      if (intent?.status === 'pending') {
        intent.status = 'canceled'
        cancelled.push(id)
      }
      return payments.retrievePayment(id)
    },
  }
  let app: Awaited<ReturnType<typeof buildApp>>
  const customer = browser(() => app)
  const stranger = browser(() => app)
  let orderId = ''

  const webhook = (paymentId: string, amountCents: number) => {
    const payload = JSON.stringify({
      id: 'evt_1',
      object: 'event',
      type: 'payment_intent.succeeded',
      data: { object: { id: paymentId, amount_received: amountCents } },
    })
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: webhookSecret })
    return app.inject({
      method: 'POST',
      url: '/webhooks/stripe',
      payload,
      headers: { 'content-type': 'application/json', 'stripe-signature': signature },
    })
  }

  beforeAll(async () => {
    await db.delete(t.users).where(inArray(t.users.email, emails))
    app = await buildApp({
      db,
      corsOrigin: [],
      config: {
        secureCookies: false,
        jwtSecret: 'test-jwt-secret-that-is-long-enough-123',
        cookieSecret: 'test-cookie-secret-that-is-long-enough',
        bank: null,
      },
      payments,
      mailer: { send: async (mail) => void sent.push(mail) },
    })
  })

  afterAll(async () => {
    await db.delete(t.orders).where(inArray(t.orders.email, emails))
    await db.delete(t.users).where(inArray(t.users.email, emails))
    await app.close()
    await pool.end()
  })

  it('keeps a guest cart in a signed cookie', async () => {
    const added = await customer.request('POST', '/api/v1/cart/lines', { id: 'teran-crvena-zemlja-2023', qty: 6 })
    expect(added.statusCode).toBe(200)
    expect(added.json().totals.wineBottles).toBe(6)
    expect(customer.jar.has('cart')).toBe(true)

    const forged = await app.inject({ method: 'GET', url: '/api/v1/cart', headers: { cookie: 'cart=eyJsIjpbXX0.bad' } })
    expect(forged.json().lines).toHaveLength(0)
  })

  it('reports no session without answering 401', async () => {
    const res = await customer.request('GET', '/api/v1/auth/session')
    expect(res.statusCode).toBe(200)
    expect(res.json()).toBeNull()

    const stale = await app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { cookie: 'session=bad' } })
    expect(stale.json()).toBeNull()
    expect(stale.cookies.find((set) => set.name === 'session')?.value).toBe('')
  })

  it('requires an account to check out', async () => {
    const res = await customer.request('POST', '/api/v1/orders', { details: { first: 'A', last: 'B', age: true } })
    expect(res.statusCode).toBe(401)
  })

  it('signs up, rejects duplicates and wrong passwords', async () => {
    const created = await customer.request('POST', '/api/v1/auth/signup', buyer)
    expect(created.statusCode).toBe(201)
    expect(created.json()).toMatchObject({ email: buyer.email, address: null })
    expect(customer.jar.has('session')).toBe(true)
    expect((await customer.request('GET', '/api/v1/auth/session')).json()).toMatchObject({ email: buyer.email })

    expect((await stranger.request('POST', '/api/v1/auth/signup', buyer)).statusCode).toBe(409)
    const wrong = await stranger.request('POST', '/api/v1/auth/login', {
      email: buyer.email,
      password: 'Wrong-Horse-9',
    })
    expect(wrong.statusCode).toBe(401)
  })

  it('asks for the 18+ confirmation when the cart holds wine', async () => {
    expect((await customer.request('GET', '/api/v1/cart')).json().totals.ageCheck).toBe(true)
    const placed = await customer.request('POST', '/api/v1/orders', {
      details: { first: 'Test', last: 'Buyer' },
      ship: 'pick',
      pay: 'card',
    })
    expect(placed.statusCode).toBe(422)
    expect(placed.json()).toMatchObject({
      message: 'You must confirm you are 18 or older',
      issues: [{ path: '/details/age', message: 'You must confirm you are 18 or older' }],
    })
  })

  it('keeps the cart until the webhook confirms payment, then emails once', async () => {
    const placed = await customer.request('POST', '/api/v1/orders', {
      details: { first: 'Test', last: 'Buyer', age: true },
      ship: 'std',
      address,
      pay: 'card',
    })
    expect(placed.statusCode).toBe(201)
    const { order, payment } = placed.json()
    orderId = order.id
    expect(payment).toEqual({ method: 'stripe', clientSecret: `secret_pi_${order.id}` })
    expect(order).toMatchObject({ status: 'pending_payment', email: buyer.email })
    expect((await customer.request('GET', '/api/v1/cart')).json().lines).toHaveLength(1)

    const paymentId = `pi_${order.id}`
    expect((await webhook(paymentId, 1)).statusCode).toBe(200)
    expect((await customer.request('GET', `/api/v1/orders/${order.id}`)).json().status).toBe('pending_payment')

    const cents = Math.round(order.total * 100)
    expect((await webhook(paymentId, cents)).statusCode).toBe(200)
    expect((await webhook(paymentId, cents)).statusCode).toBe(200)

    const paid = (await customer.request('GET', `/api/v1/orders/${order.id}`)).json()
    expect(paid.status).toBe('paid')
    expect(paid.paidAt).not.toBeNull()
    expect((await customer.request('GET', '/api/v1/cart')).json().lines).toHaveLength(0)
    expect(sent.filter((mail) => mail.subject.includes(order.number))).toHaveLength(1)
  })

  it('saves the delivery address and lists the customer’s orders', async () => {
    expect((await customer.request('GET', '/api/v1/account')).json().address).toEqual(address)
    const orders = (await customer.request('GET', '/api/v1/orders')).json()
    expect(orders.map((order: { id: string }) => order.id)).toEqual([orderId])

    const updated = await customer.request('PATCH', '/api/v1/account', { phone: '+38512345678', address: null })
    expect(updated.json()).toMatchObject({ phone: '+385 1 2345 678', address: null })
  })

  it('hides orders from other accounts and logs out', async () => {
    expect((await stranger.request('POST', '/api/v1/auth/signup', other)).statusCode).toBe(201)
    expect((await stranger.request('GET', `/api/v1/orders/${orderId}`)).statusCode).toBe(404)

    expect((await customer.request('POST', '/api/v1/auth/logout')).statusCode).toBe(204)
    expect((await customer.request('GET', '/api/v1/account')).statusCode).toBe(401)
    expect((await customer.request('GET', '/api/v1/auth/session')).json()).toBeNull()
    expect((await customer.request('POST', '/api/v1/auth/login', buyer)).statusCode).toBe(200)
  })

  it('rejects unsigned webhooks', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/stripe',
      payload: '{}',
      headers: { 'content-type': 'application/json' },
    })
    expect(res.statusCode).toBe(400)
  })

  describe('unpaid card orders', () => {
    const shop = browser(() => app)
    const details = { first: 'Test', last: 'Shopper', age: true }
    const place = (first = details.first) =>
      shop.request('POST', '/api/v1/orders', { details: { ...details, first }, ship: 'pick', pay: 'card' })
    const statusOf = async (id: string) => (await shop.request('GET', `/api/v1/orders/${id}`)).json().status
    const pendingInCart = async () => (await shop.request('GET', '/api/v1/cart')).json().lines.length
    const ids = { first: '', second: '' }

    beforeAll(async () => {
      expect((await shop.request('POST', '/api/v1/auth/signup', shopper)).statusCode).toBe(201)
      await shop.request('POST', '/api/v1/cart/lines', { id: teran, qty: 1 })
    })

    it('returns the same pending order when the same checkout is placed again', async () => {
      const first = await place()
      const again = await place()
      ids.first = first.json().order.id
      expect(again.json().order.id).toBe(ids.first)
      expect(again.json().payment).toEqual({ method: 'stripe', clientSecret: `secret_pi_${ids.first}` })
      expect(created.filter((id) => id.includes(ids.first))).toHaveLength(1)
    })

    it('places a new order when the checkout changed and leaves the old one payable', async () => {
      ids.second = (await place('Changed')).json().order.id
      expect(ids.second).not.toBe(ids.first)
      expect(await statusOf(ids.first)).toBe('pending_payment')
      expect(cancelled).toEqual([])
    })

    it('pays an older unpaid order without touching the cart', async () => {
      const res = await shop.request('POST', `/api/v1/orders/${ids.first}/payment`)
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({
        order: { id: ids.first, status: 'pending_payment' },
        payment: { method: 'stripe', clientSecret: `secret_pi_${ids.first}` },
      })
      expect(await pendingInCart()).toBe(1)

      const stranger2 = browser(() => app)
      await stranger2.request('POST', '/api/v1/auth/login', other)
      expect((await stranger2.request('POST', `/api/v1/orders/${ids.first}/payment`)).statusCode).toBe(404)
      expect((await stranger2.request('POST', `/api/v1/orders/${ids.first}/cancel`)).statusCode).toBe(404)
    })

    it('starts a new payment when Stripe cancelled the old one', async () => {
      intents.set(`pi_${ids.first}`, { status: 'canceled', amountCents: 0 })
      const res = await shop.request('POST', `/api/v1/orders/${ids.first}/payment`)
      expect(res.statusCode).toBe(200)
      const replacement = created.at(-1) ?? ''
      expect(replacement).not.toBe(`pi_${ids.first}`)
      expect(res.json().payment.clientSecret).toBe(`secret_${replacement}`)
      const [row] = await db.select().from(t.orders).where(eq(t.orders.id, ids.first))
      expect(row?.paymentIntentId).toBe(replacement)
      expect(row?.status).toBe('pending_payment')
    })

    it('refuses to pay when an item is no longer in stock, without changing the order', async () => {
      const [wine] = await db.select({ left: t.wines.left }).from(t.wines).where(eq(t.wines.id, teran))
      await db.update(t.wines).set({ left: 0 }).where(eq(t.wines.id, teran))
      try {
        const res = await shop.request('POST', `/api/v1/orders/${ids.first}/payment`)
        expect(res.statusCode).toBe(409)
        expect(res.json().message).toMatch(/is no longer available$/)
        expect(await statusOf(ids.first)).toBe('pending_payment')
      } finally {
        await db
          .update(t.wines)
          .set({ left: wine?.left ?? null })
          .where(eq(t.wines.id, teran))
      }
    })

    it('marks an order paid in the meantime and refuses to pay it again', async () => {
      const [row] = await db.select().from(t.orders).where(eq(t.orders.id, ids.first))
      intents.set(row?.paymentIntentId ?? '', { status: 'succeeded', amountCents: Math.round((row?.total ?? 0) * 100) })
      const res = await shop.request('POST', `/api/v1/orders/${ids.first}/payment`)
      expect(res.statusCode).toBe(409)
      expect(res.json().message).toBe('This order is already paid')
      expect(await statusOf(ids.first)).toBe('paid')
      expect(await pendingInCart()).toBe(1)
    })

    it('lets the customer cancel an unpaid order and turns the cart back into a normal cart', async () => {
      const res = await shop.request('POST', `/api/v1/orders/${ids.second}/cancel`)
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ id: ids.second, status: 'cancelled' })
      expect(cancelled).toEqual([`pi_${ids.second}`])
      expect(await pendingInCart()).toBe(1)

      const again = await shop.request('POST', `/api/v1/orders/${ids.second}/cancel`)
      expect(again.statusCode).toBe(409)
      expect(again.json().message).toBe('This order is cancelled')
      const pay = await shop.request('POST', `/api/v1/orders/${ids.second}/payment`)
      expect(pay.json().message).toBe('This order is cancelled')

      const fresh = (await place()).json().order.id
      expect(fresh).not.toBe(ids.second)
      expect(await statusOf(fresh)).toBe('pending_payment')
    })
  })
})
