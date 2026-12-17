import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import * as orders from '../../../controllers/order.controller.ts'
import {
  cancelOrderSchema,
  getOrderSchema,
  listOrdersSchema,
  payOrderSchema,
  placeOrderSchema,
} from '../../../dto/order.dto.ts'

export const orderRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.authenticate)
  app.post('/', { schema: placeOrderSchema }, orders.placeOrder)
  app.get('/', { schema: listOrdersSchema }, orders.listOrders)
  app.get('/:id', { schema: getOrderSchema }, orders.getOrder)
  app.post('/:id/payment', { schema: payOrderSchema }, orders.payOrder)
  app.post('/:id/cancel', { schema: cancelOrderSchema }, orders.cancelOrder)
}
