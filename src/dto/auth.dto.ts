import type { FastifySchema } from 'fastify'
import { z } from 'zod'
import { HUMAN_CHECK_TOKEN_MAX_LENGTH } from '../config/constants.ts'
import { accountSchema, password, personName, phone } from './account.dto.ts'

const email = z.email().max(254)
const turnstileToken = z
  .string()
  .max(HUMAN_CHECK_TOKEN_MAX_LENGTH)
  .optional()
  .describe('Cloudflare Turnstile token from the form; required when the API has TURNSTILE_SECRET_KEY')
const tags = ['auth']

export const signupSchema = {
  tags,
  summary:
    'Create an account and log in (sets the session cookie). 403 if the human check fails, 503 if it can’t run, 409 if the email is taken',
  body: z.object({
    email,
    password,
    firstName: personName,
    lastName: personName,
    phone: phone.optional(),
    turnstileToken,
  }),
  response: { 201: accountSchema },
} satisfies FastifySchema

export const loginSchema = {
  tags,
  summary:
    'Log in (sets the session cookie). 400 if the password breaks the signup rules, 403 if the human check fails, 503 if it can’t run, 401 if the password is wrong',
  body: z.object({ email, password, turnstileToken }),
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

const redirect = { 302: z.undefined().describe('Redirect') }

export const googleStartSchema = {
  tags,
  summary: 'Start “Continue with Google”: redirects to Google. 404 when Google sign-in is not configured',
  querystring: z.object({
    returnTo: z
      .string()
      .optional()
      .describe('Storefront path to land on after signing in; must start with a single /. Defaults to /account'),
  }),
  response: { ...redirect, 404: z.object({ statusCode: z.number(), error: z.string(), message: z.string() }) },
} satisfies FastifySchema

export const googleCallbackSchema = {
  tags,
  summary:
    'Google’s redirect target: sets the session cookie and redirects to the storefront, or to /login?authError=google',
  querystring: z.object({
    code: z.string().optional(),
    state: z.string().optional(),
    error: z.string().optional(),
  }),
  response: redirect,
} satisfies FastifySchema

export const providersSchema = {
  tags,
  summary: 'Which sign-in providers are configured, so the storefront only shows working buttons',
  response: { 200: z.object({ google: z.boolean() }) },
} satisfies FastifySchema
