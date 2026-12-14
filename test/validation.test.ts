import { describe, expect, it } from 'vitest'
import { PHONE_MESSAGE } from '../src/config/constants.ts'
import { updateAccountSchema } from '../src/dto/account.dto.ts'
import { loginSchema, signupSchema } from '../src/dto/auth.dto.ts'
import { placeOrderBody } from '../src/dto/order.dto.ts'

const signup = { email: 'a@example.com', password: 'Olive-Oil-7', firstName: 'Ana', lastName: 'Kos' }
const order = { details: { first: 'Ana', last: 'Kos' }, ship: 'pick', pay: 'card' }

const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((issue) => issue.message) ?? []

const passwordErrors = (password: string) => messages(signupSchema.body.safeParse({ ...signup, password }))
const nameErrors = (firstName: string) => messages(signupSchema.body.safeParse({ ...signup, firstName }))
const phoneValid = (phone: string) => signupSchema.body.safeParse({ ...signup, phone }).success
const storedPhone = (phone: string) => signupSchema.body.parse({ ...signup, phone }).phone

describe('password rules', () => {
  it('accepts a password with every kind of character, including non-Latin letters', () => {
    expect(passwordErrors('Olive-Oil-7')).toEqual([])
    expect(passwordErrors('Вино-Pula-2026')).toEqual([])
  })

  it('names each missing rule', () => {
    expect(passwordErrors('OLIVE-OIL-7')).toEqual(['Add a lowercase letter'])
    expect(passwordErrors('olive-oil-7')).toEqual(['Add an uppercase letter'])
    expect(passwordErrors('Olive-Oil-x')).toEqual(['Add a number'])
    expect(passwordErrors('OliveOil7x')).toEqual(['Add a special character'])
    expect(passwordErrors('Olive Oil-7')).toEqual(['Remove the spaces'])
  })

  it('takes 8 to 50 characters', () => {
    expect(passwordErrors('Ol-ive7')).toHaveLength(1)
    expect(passwordErrors(`Ol-7${'a'.repeat(46)}`)).toEqual([])
    expect(passwordErrors(`Ol-7${'a'.repeat(47)}`)).toHaveLength(1)
  })

  it('applies the same rules at login', () => {
    expect(loginSchema.body.safeParse({ email: signup.email, password: 'Olive-Oil-7' }).success).toBe(true)
    expect(messages(loginSchema.body.safeParse({ email: signup.email, password: 'olive oil' }))).toEqual([
      'Add an uppercase letter',
      'Add a number',
      'Add a special character',
      'Remove the spaces',
    ])
  })
})

describe('name rules', () => {
  it('accepts letters, accents, spaces, hyphens, apostrophes and dots', () => {
    for (const name of ['Ana', 'Željka', 'Anne-Marie', 'O’Brien', "D'Arcy", 'Mary Jo', 'St. John', 'Đurđa']) {
      expect(nameErrors(name)).toEqual([])
    }
  })

  it('trims and rejects anything else', () => {
    expect(signupSchema.body.parse({ ...signup, firstName: '  Ana  ' }).firstName).toBe('Ana')
    for (const name of ['-Ana', 'Ana1', 'Ana!', '<b>']) {
      expect(nameErrors(name)).toEqual(['Use letters, spaces, hyphens and apostrophes only'])
    }
    expect(nameErrors('')).toHaveLength(2)
    expect(nameErrors('A'.repeat(51))).toHaveLength(1)
  })

  it('checks names on the account and on orders', () => {
    expect(updateAccountSchema.body.safeParse({ lastName: 'Kos2' }).success).toBe(false)
    expect(placeOrderBody.safeParse({ ...order, details: { ...order.details, first: 'A1' } }).success).toBe(false)
    expect(placeOrderBody.safeParse(order).success).toBe(true)
  })
})

describe('phone rules', () => {
  it('accepts an empty phone or a complete international number', () => {
    for (const phone of ['', '   ', '+385 91 234 5678', '+385912345678', '+44 7400 123456', '+49 1512 3456789'])
      expect(phoneValid(phone)).toBe(true)
  })

  it('rejects numbers too short or too long for their country, without a country code, or not numbers', () => {
    for (const phone of ['+385 91 23', '+385 91 234 5678 999', '123456', 'abc']) expect(phoneValid(phone)).toBe(false)
  })

  it('reports the rule under the phone field', () => {
    const issues = signupSchema.body.safeParse({ ...signup, phone: '123456' }).error?.issues ?? []
    expect(issues.map(({ path, message }) => ({ path, message }))).toEqual([
      { path: ['phone'], message: PHONE_MESSAGE },
    ])
  })

  it('stores numbers in international format', () => {
    expect(storedPhone('+385912345678')).toBe('+385 91 234 5678')
    expect(storedPhone(' +44 7400 123456 ')).toBe('+44 7400 123456')
    expect(storedPhone('')).toBe('')
  })

  it('checks and formats phones on the account and on orders, and still lets the account clear it', () => {
    expect(updateAccountSchema.body.safeParse({ phone: 'call me' }).success).toBe(false)
    expect(updateAccountSchema.body.safeParse({ phone: null }).data).toEqual({ phone: null })
    expect(updateAccountSchema.body.safeParse({ phone: '+385912345678' }).data).toEqual({ phone: '+385 91 234 5678' })
    expect(placeOrderBody.safeParse({ ...order, details: { ...order.details, phone: 'x' } }).success).toBe(false)
    expect(placeOrderBody.safeParse({ ...order, pay: 'bank' }).success).toBe(false)
    expect(
      placeOrderBody.parse({ ...order, details: { ...order.details, phone: '+385912345678' } }).details.phone,
    ).toBe('+385 91 234 5678')
  })
})
