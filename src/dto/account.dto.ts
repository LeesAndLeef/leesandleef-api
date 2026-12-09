import type { FastifySchema } from 'fastify'
import { z } from 'zod'
import {
  NAME_MAX_LENGTH,
  NAME_MESSAGE,
  NAME_PATTERN,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_RULES,
  PHONE_PATTERN,
} from '../config/constants.ts'

export const text = (max = 120) => z.string().trim().min(1).max(max)

export const personName = text(NAME_MAX_LENGTH).regex(NAME_PATTERN, NAME_MESSAGE)

export const phone = z
  .string()
  .trim()
  .refine((value) => value === '' || PHONE_PATTERN.test(value), 'Enter a valid phone number')

export const password = PASSWORD_RULES.reduce(
  (schema, rule) => schema.regex(rule.pattern, rule.message),
  z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH),
)

export const addressSchema = z.object({
  street: text(200),
  postcode: text(20),
  city: text(),
  country: text(),
  door: z.string().trim().max(200).optional(),
})

export const accountSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  phone: z.string().nullable(),
  address: addressSchema.nullable(),
})

const tags = ['account']
const security = [{ cookieAuth: [] }]

export const getAccountSchema = {
  tags,
  security,
  summary: 'The logged-in customer',
  response: { 200: accountSchema },
} satisfies FastifySchema

export const updateAccountSchema = {
  tags,
  security,
  summary: 'Change name, phone or default delivery address (null clears phone or address)',
  body: z.object({
    firstName: personName.optional(),
    lastName: personName.optional(),
    phone: phone.nullable().optional(),
    address: addressSchema.nullable().optional(),
  }),
  response: { 200: accountSchema },
} satisfies FastifySchema
