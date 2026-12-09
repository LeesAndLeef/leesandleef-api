import type { FastifySchema } from 'fastify'
import { z } from 'zod'
import { accountSchema, password, personName, phone } from './account.dto.ts'

const email = z.email().max(254)
const tags = ['auth']

export const signupSchema = {
  tags,
  summary: 'Create an account and log in (sets the session cookie). 409 if the email is taken',
  body: z.object({
    email,
    password,
    firstName: personName,
    lastName: personName,
    phone: phone.optional(),
  }),
  response: { 201: accountSchema },
} satisfies FastifySchema

export const loginSchema = {
  tags,
  summary: 'Log in (sets the session cookie). 400 if the password breaks the signup rules, 401 if it is wrong',
  body: z.object({ email, password }),
  response: { 200: accountSchema },
} satisfies FastifySchema

export const logoutSchema = {
  tags,
  summary: 'Log out (clears the session cookie)',
  response: { 204: z.undefined().describe('Logged out') },
} satisfies FastifySchema

export const sessionSchema = {
  tags,
  summary: 'The logged-in customer, or null without a valid session (never 401)',
  response: { 200: accountSchema.nullable() },
} satisfies FastifySchema
