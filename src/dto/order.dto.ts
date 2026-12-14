import type { FastifySchema } from 'fastify'
import { z } from 'zod'
import { ORDER_STATUSES, PAY_METHODS, SHIP_METHODS } from '../config/constants.ts'
import { addressSchema, personName, phone } from './account.dto.ts'
import { pricedLineSchema } from './cart.dto.ts'

export const placeOrderBody = z
  .object({
    details: z.object({
      first: personName,
      last: personName,
      phone: phone.optional(),
      age: z.boolean().default(false).describe('18+ confirmation, required when the cart holds wine or a Club plan'),
      news: z.boolean().default(false),
    }),
    ship: z.enum(SHIP_METHODS),
    address: addressSchema.optional(),
    pay: z.enum(PAY_METHODS),
  })
  .refine((body) => body.ship === 'pick' || body.address, {
    error: 'A delivery address is required unless you collect at the cellar',
    path: ['address'],
  })

export type PlaceOrderInput = z.infer<typeof placeOrderBody>

const orderLineSchema = pricedLineSchema.omit({ maxQty: true }).partial({ item: true, glass: true })

export const orderSchema = z.object({
  id: z.uuid(),
  number: z.string(),
  status: z.enum(ORDER_STATUSES),
  firstName: z.string(),
  email: z.string(),
  shipName: z.string(),
  payName: z.string(),
  shipTo: z.string(),
  giftNote: z.string().nullable(),
  promo: z.string().nullable(),
  lines: z.array(orderLineSchema),
  totals: z.object({
    subtotal: z.number(),
    mixDiscount: z.number(),
    promoDiscount: z.number(),
    shipping: z.number(),
    total: z.number(),
  }),
  total: z.number(),
  createdAt: z.date(),
  paidAt: z.date().nullable(),
})

export const paymentSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('stripe'), clientSecret: z.string() }),
  z.object({
    method: z.literal('bank'),
    beneficiary: z.string(),
    iban: z.string(),
    bic: z.string().optional(),
    reference: z.string(),
    amount: z.number(),
  }),
  z.object({ method: z.literal('none') }),
])

export const placedOrderSchema = z.object({ order: orderSchema, payment: paymentSchema })

const security = [{ cookieAuth: [] }]

export const placeOrderSchema = {
  tags: ['orders'],
  security,
  summary:
    'Place an order from the cart cookie (login required). Card and wallet orders return a Stripe client secret and keep the cart until payment succeeds; bank orders return transfer details',
  body: placeOrderBody,
  response: { 201: placedOrderSchema },
} satisfies FastifySchema

export const listOrdersSchema = {
  tags: ['orders'],
  security,
  summary: 'The logged-in customer’s orders, newest first',
  response: { 200: z.array(orderSchema) },
} satisfies FastifySchema

export const getOrderSchema = {
  tags: ['orders'],
  security,
  summary: 'One of the logged-in customer’s orders. Pending card payments are re-checked with the provider',
  params: z.object({ id: z.uuid() }),
  response: { 200: orderSchema },
} satisfies FastifySchema

export const payOrderSchema = {
  tags: ['orders'],
  security,
  summary:
    'Pay one of your unpaid (pending_payment) orders at its stored total. Re-checks stock and reuses the Stripe payment, or starts a new one if Stripe cancelled it. 404 if it isn’t yours, 409 if it is paid or cancelled or an item is no longer available',
  params: z.object({ id: z.uuid() }),
  response: { 200: placedOrderSchema },
} satisfies FastifySchema

export const cancelOrderSchema = {
  tags: ['orders'],
  security,
  summary:
    'Cancel one of your unpaid (pending_payment) orders and its Stripe payment. 404 if it isn’t yours, 409 if it is paid, cancelled or its payment is processing',
  params: z.object({ id: z.uuid() }),
  response: { 200: orderSchema },
} satisfies FastifySchema
