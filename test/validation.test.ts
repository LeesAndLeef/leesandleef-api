import { describe, expect, it } from 'vitest'
import { updateAccountSchema } from '../src/dto/account.dto.ts'
import { loginSchema, signupSchema } from '../src/dto/auth.dto.ts'
import { placeOrderBody } from '../src/dto/order.dto.ts'

const signup = { email: 'a@example.com', password: 'Olive-Oil-7', firstName: 'Ana', lastName: 'Kos' }
const order = { details: { first: 'Ana', last: 'Kos', age: true }, ship: 'pick', pay: 'bank' }

const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((issue) => issue.message) ?? []

const passwordErrors = (password: string) => messages(signupSchema.body.safeParse({ ...signup, password }))
const nameErrors = (firstName: string) => messages(signupSchema.body.safeParse({ ...signup, firstName }))
const phoneValid = (phone: string) => signupSchema.body.safeParse({ ...signup, phone }).success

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
  it('accepts an empty phone or 6 to 20 digits, spaces, brackets and hyphens', () => {
    for (const phone of ['', '   ', '+385 1 234', '(052) 123-456', '123456']) expect(phoneValid(phone)).toBe(true)
  })

  it('rejects letters, short and long numbers and a plus in the middle', () => {
    for (const phone of ['12345', '1'.repeat(21), '+385 abc 123', '385+123456']) expect(phoneValid(phone)).toBe(false)
  })

  it('checks phones on the account and on orders, and still lets the account clear it', () => {
    expect(updateAccountSchema.body.safeParse({ phone: 'call me' }).success).toBe(false)
    expect(updateAccountSchema.body.safeParse({ phone: null }).success).toBe(true)
    expect(placeOrderBody.safeParse({ ...order, details: { ...order.details, phone: 'x' } }).success).toBe(false)
  })
})
