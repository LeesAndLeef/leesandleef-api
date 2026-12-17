import type {
  cancelOrderSchema,
  getOrderSchema,
  listOrdersSchema,
  payOrderSchema,
  placeOrderSchema,
} from '../dto/order.dto.ts'
import { readCart, writeCart } from '../lib/cartSession.ts'
import { currentUserId } from '../lib/session.ts'
import {
  cancelOrder as cancel,
  getOrderForUser,
  listOrders as list,
  payOrder as pay,
  placeOrder as place,
} from '../services/order.service.ts'
import type { Reply, Request } from '../types/http.ts'

export async function placeOrder(req: Request<typeof placeOrderSchema>, reply: Reply<typeof placeOrderSchema>) {
  const { cart, ...placed } = await place(req.server, currentUserId(req), readCart(req), req.body)
  writeCart(req, reply, cart)
  return reply.code(201).send(placed)
}

export async function listOrders(req: Request<typeof listOrdersSchema>) {
  return list(req.server.db, currentUserId(req))
}

export async function getOrder(req: Request<typeof getOrderSchema>) {
  return getOrderForUser(req.server, currentUserId(req), req.params.id)
}

export async function payOrder(req: Request<typeof payOrderSchema>, reply: Reply<typeof payOrderSchema>) {
  const { cart, ...paying } = await pay(req.server, currentUserId(req), req.params.id, readCart(req))
  writeCart(req, reply, cart)
  return paying
}

export async function cancelOrder(req: Request<typeof cancelOrderSchema>, reply: Reply<typeof cancelOrderSchema>) {
  const { cart, order } = await cancel(req.server, currentUserId(req), req.params.id, readCart(req))
  writeCart(req, reply, cart)
  return order
}
