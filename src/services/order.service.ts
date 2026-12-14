import {
  AGE_CHECK_MESSAGE,
  ORDER_ALREADY_PAID,
  ORDER_AWAITING_TRANSFER,
  ORDER_CANCELLED,
  PAYMENT_PROCESSING,
} from '../config/constants.ts'
import type { Db, DbOrTx } from '../db/client.ts'
import type { PlaceOrderInput } from '../dto/order.dto.ts'
import { newOrderNumber } from '../lib/orderNumber.ts'
import type { OrderView } from '../lib/orderView.ts'
import { shippingOptions } from '../lib/pricing.ts'
import { isAvailable } from '../lib/stock.ts'
import * as repo from '../repositories/order.repository.ts'
import { findItems } from '../repositories/product.repository.ts'
import { findSite } from '../repositories/site.repository.ts'
import { updateUser } from '../repositories/user.repository.ts'
import type { CartState } from '../types/cart.ts'
import type { Deps } from '../types/deps.ts'
import type { PaymentInstructions } from '../types/order.ts'
import { conflict, HttpError, notFound, unprocessable } from '../utils/errors.ts'
import { toCents } from '../utils/money.ts'
import { addressColumns, requireUser } from './account.service.ts'
import { emptied, priceCart, settleCart } from './cart.service.ts'
import { sendOrderConfirmation } from './email.service.ts'
import { subscribe } from './newsletter.service.ts'
import { loadOrderView, loadOrderViews } from './orderView.service.ts'
import { confirmPayment, syncPayment } from './payment.service.ts'

export interface PlacedOrder {
  order: OrderView
  payment: PaymentInstructions
  cart: CartState
}

type DraftLine = Omit<repo.OrderLineRow, 'orderId'>
type DraftOrder = Omit<repo.NewOrder, 'number'>

const NOT_PAYABLE: Record<Exclude<repo.OrderStatus, 'pending_payment'>, string> = {
  paid: ORDER_ALREADY_PAID,
  shipped: ORDER_ALREADY_PAID,
  cancelled: ORDER_CANCELLED,
  awaiting_transfer: ORDER_AWAITING_TRANSFER,
}

const normalizeCountry = (country: string) => country.replace(/^the /i, '').toLowerCase()

async function draftOrder(db: DbOrTx, userId: string, state: CartState, input: PlaceOrderInput, bankEnabled: boolean) {
  const user = await requireUser(db, userId)
  const settled = await settleCart(db, state)
  const cart = await priceCart(db, settled)
  if (cart.lines.length === 0) throw conflict('Your cart is empty')
  if (cart.totals.ageCheck && !input.details.age) throw unprocessable(AGE_CHECK_MESSAGE, '/details/age')
  if (input.pay === 'bank' && !bankEnabled) throw unprocessable('Bank transfer isn’t available right now')

  const address = input.ship === 'pick' ? undefined : input.address
  if (address) {
    const site = await findSite(db)
    if (!site.shipCountries.map(normalizeCountry).includes(normalizeCountry(address.country))) {
      throw unprocessable(`We don’t ship to ${address.country} yet`)
    }
  }

  const delivery = shippingOptions(cart.totals).find((option) => option.id === input.ship)
  if (!delivery) throw unprocessable(`Unknown delivery option ${input.ship}`)

  const order: DraftOrder = {
    status: input.pay === 'bank' ? 'awaiting_transfer' : 'pending_payment',
    userId,
    firstName: input.details.first,
    lastName: input.details.last,
    email: user.email,
    phone: input.details.phone || null,
    shipMethod: input.ship,
    ...addressColumns(address ?? null),
    payMethod: input.pay,
    giftNote: cart.giftNote,
    promo: cart.promo,
    subtotal: cart.totals.subtotal,
    mixDiscount: cart.totals.mixDiscount,
    promoDiscount: cart.totals.promoDiscount,
    shipping: delivery.price,
    total: delivery.total,
  }
  const lines: DraftLine[] = cart.lines.map((line, position) => ({
    position,
    itemId: line.id,
    kind: line.kind,
    option: line.option ?? null,
    name: line.name,
    meta: line.meta,
    unit: line.unit,
    qty: line.qty,
    total: line.total,
  }))
  return { order, lines, address, state: settled }
}

async function saveCheckoutDetails(db: DbOrTx, userId: string, input: PlaceOrderInput, order: repo.OrderRow) {
  const address = input.ship === 'pick' ? undefined : input.address
  await updateUser(db, userId, {
    firstName: input.details.first,
    lastName: input.details.last,
    ...(order.phone && { phone: order.phone }),
    ...(address && addressColumns(address)),
  })
  if (input.details.news) await subscribe(db, order.email, 'checkout')
}

function createOrder(db: Db, userId: string, state: CartState, input: PlaceOrderInput, bankEnabled: boolean) {
  return db.transaction(async (tx) => {
    const draft = await draftOrder(tx, userId, state, input, bankEnabled)
    const order = await repo.insertOrder(tx, { ...draft.order, number: newOrderNumber() }, draft.lines)
    await saveCheckoutDetails(tx, userId, input, order)
    return { order, state: draft.state }
  })
}

const lineFields = ({ position, itemId, kind, option, name, meta, unit, qty, total }: DraftLine) =>
  JSON.stringify([position, itemId, kind, option, name, meta, unit, qty, total])

function isSameOrder(order: repo.OrderRow, lines: DraftLine[], draft: { order: DraftOrder; lines: DraftLine[] }) {
  const sameFields = Object.entries(draft.order).every(([key, value]) => order[key as keyof DraftOrder] === value)
  return sameFields && lines.map(lineFields).join() === draft.lines.map(lineFields).join()
}

async function findSamePendingOrder(deps: Deps, userId: string, state: CartState, input: PlaceOrderInput) {
  const { db } = deps
  if (!state.pendingOrderId) return undefined
  const pending = await repo.findOrder(db, state.pendingOrderId)
  if (pending?.status !== 'pending_payment' || pending.userId !== userId || !pending.paymentIntentId) return undefined

  await syncPayment(deps, pending.paymentIntentId)
  const order = await repo.findOrder(db, pending.id)
  if (order?.status !== 'pending_payment') return undefined

  const draft = await draftOrder(db, userId, state, input, deps.config.bank !== null)
  const lines = await repo.findOrderLines(db, [order.id])
  if (!isSameOrder(order, lines, draft)) return undefined
  await saveCheckoutDetails(db, userId, input, order)
  return order
}

async function startPayment(deps: Deps, order: repo.OrderRow, replaces?: string) {
  const amountCents = toCents(order.total)
  const payment = await deps.payments.createPayment({
    orderId: order.id,
    orderNumber: order.number,
    amountCents,
    ...(replaces && { replaces }),
  })
  await repo.setPaymentIntent(deps.db, order.id, payment.id)
  return { ...payment, amountCents }
}

async function requestPayment(deps: Deps, order: repo.OrderRow): Promise<PaymentInstructions> {
  const existing = order.paymentIntentId ? await deps.payments.retrievePayment(order.paymentIntentId) : undefined
  let payment = existing
  if (!payment || payment.status === 'canceled') {
    try {
      payment = await startPayment(deps, order, existing?.id)
    } catch (error) {
      deps.log.error({ err: error, orderId: order.id }, 'Could not create payment')
      throw new HttpError(502, 'Payment provider is unavailable, please try again')
    }
  }
  if (payment.status === 'succeeded') {
    await confirmPayment(deps, payment.id, payment.amountCents)
    return { method: 'none' }
  }
  if (!payment.clientSecret) throw new HttpError(502, 'Payment provider returned no client secret')
  return { method: 'stripe', clientSecret: payment.clientSecret }
}

export async function placeOrder(
  deps: Deps,
  userId: string,
  cartState: CartState,
  input: PlaceOrderInput,
): Promise<PlacedOrder> {
  const { db, config } = deps
  const same = await findSamePendingOrder(deps, userId, cartState, input)
  if (same) {
    const payment = await requestPayment(deps, same)
    const cart = payment.method === 'none' ? emptied(cartState) : cartState
    return { order: await loadOrderView(db, same.id), payment, cart }
  }

  const { order, state } = await createOrder(db, userId, cartState, input, config.bank !== null)

  if (order.status === 'awaiting_transfer' && config.bank) {
    await sendOrderConfirmation(deps, order.id)
    return {
      order: await loadOrderView(db, order.id),
      payment: { method: 'bank', ...config.bank, reference: order.number, amount: order.total },
      cart: emptied(state),
    }
  }

  let payment: Awaited<ReturnType<typeof startPayment>>
  try {
    payment = await startPayment(deps, order)
  } catch (error) {
    deps.log.error({ err: error, orderId: order.id }, 'Could not create payment')
    await repo.transition(db, order.id, 'pending_payment', 'cancelled')
    throw new HttpError(502, 'Payment provider is unavailable, please try again')
  }

  if (payment.status === 'succeeded') {
    await confirmPayment(deps, payment.id, payment.amountCents)
    return { order: await loadOrderView(db, order.id), payment: { method: 'none' }, cart: emptied(state) }
  }
  if (!payment.clientSecret) throw new HttpError(502, 'Payment provider returned no client secret')
  return {
    order: await loadOrderView(db, order.id),
    payment: { method: 'stripe', clientSecret: payment.clientSecret },
    cart: { ...state, pendingOrderId: order.id },
  }
}

async function requirePendingOrder(deps: Deps, userId: string, orderId: string) {
  const found = await repo.findOrder(deps.db, orderId)
  if (!found || found.userId !== userId) throw notFound('Order not found')
  if (found.status === 'pending_payment' && found.paymentIntentId) await syncPayment(deps, found.paymentIntentId)
  const order = (await repo.findOrder(deps.db, orderId)) ?? found
  if (order.status !== 'pending_payment') throw conflict(NOT_PAYABLE[order.status])
  return order
}

async function requireInStock(db: Db, orderId: string) {
  const lines = await repo.findOrderLines(db, [orderId])
  const items = await findItems(
    db,
    lines.map((line) => line.itemId),
  )
  const missing = lines.find((line) => !isAvailable(items.get(line.itemId), line.qty))
  if (missing) throw conflict(`${missing.name} is no longer available`)
}

export async function payOrder(deps: Deps, userId: string, orderId: string, cart: CartState): Promise<PlacedOrder> {
  const order = await requirePendingOrder(deps, userId, orderId)
  await requireInStock(deps.db, order.id)
  const payment = await requestPayment(deps, order)
  const paidFromCart = payment.method === 'none' && cart.pendingOrderId === order.id
  return { order: await loadOrderView(deps.db, order.id), payment, cart: paidFromCart ? emptied(cart) : cart }
}

export async function cancelOrder(deps: Deps, userId: string, orderId: string, cart: CartState) {
  const order = await requirePendingOrder(deps, userId, orderId)
  if (order.paymentIntentId) {
    const payment = await deps.payments.cancelPayment(order.paymentIntentId)
    if (payment.status === 'succeeded') {
      await confirmPayment(deps, payment.id, payment.amountCents)
      throw conflict(ORDER_ALREADY_PAID)
    }
    if (payment.status === 'pending') throw conflict(PAYMENT_PROCESSING)
  }
  await repo.transition(deps.db, order.id, 'pending_payment', 'cancelled')
  return {
    order: await loadOrderView(deps.db, order.id),
    cart: cart.pendingOrderId === order.id ? { ...cart, pendingOrderId: null } : cart,
  }
}

export async function listOrders(db: Db, userId: string) {
  return loadOrderViews(db, await repo.findOrdersByUser(db, userId))
}

export async function getOrderForUser(deps: Deps, userId: string, orderId: string) {
  const order = await repo.findOrder(deps.db, orderId)
  if (!order || order.userId !== userId) throw notFound('Order not found')
  if (order.status === 'pending_payment' && order.paymentIntentId) await syncPayment(deps, order.paymentIntentId)
  return loadOrderView(deps.db, orderId)
}
