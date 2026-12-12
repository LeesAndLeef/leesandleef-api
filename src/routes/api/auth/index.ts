import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import * as auth from '../../../controllers/auth.controller.ts'
import {
  googleCallbackSchema,
  googleStartSchema,
  loginSchema,
  logoutSchema,
  providersSchema,
  sessionSchema,
  signupSchema,
} from '../../../dto/auth.dto.ts'

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post('/signup', { schema: signupSchema }, auth.signup)
  app.post('/login', { schema: loginSchema }, auth.login)
  app.get('/session', { schema: sessionSchema }, auth.session)
  app.post('/logout', { schema: logoutSchema }, auth.logout)
  app.get('/providers', { schema: providersSchema }, auth.providers)
  app.get('/google', { schema: googleStartSchema }, auth.googleStart)
  app.get('/google/callback', { schema: googleCallbackSchema }, auth.googleCallback)
}
