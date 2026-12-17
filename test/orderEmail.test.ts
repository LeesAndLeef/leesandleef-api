import { describe, expect, it } from 'vitest'
import { orderEmail } from '../src/lib/emails/orderEmail.ts'
import type { OrderView } from '../src/lib/orderView.ts'

const order: OrderView = {
  id: '00000000-0000-4000-8000-000000000000',
  number: 'LL-TEST1',
  status: 'paid',
  firstName: '<Ana>',
  email: 'ana@example.com',
  shipName: 'Standard courier',
  payName: 'Card',
  shipTo: 'Main 1, 1010 Vienna, Austria',
  giftNote: 'Happy birthday & cheers',
  promo: 'HARVEST10',
  lines: [
    {
      key: 'teran',
      id: 'teran',
      qty: 6,
      kind: 'wine',
      name: 'Teran 2023',
      meta: 'Red · Istria',
      unit: 24,
      total: 144,
      isWine: true,
      isClub: false,
    },
  ],
  totals: { subtotal: 144, mixDiscount: 14.4, promoDiscount: 12.96, shipping: 9.9, total: 126.54 },
  total: 126.54,
  createdAt: new Date(),
  paidAt: new Date(),
}
const site = { street: 'Ulica Podrumara 7', city: '52000 Pazin, Croatia', email: 'hello@example.com' }

describe('orderEmail', () => {
  it('escapes customer input in the HTML', () => {
    const mail = orderEmail({ order, site })
    expect(mail.html).toContain('Hi &lt;Ana&gt;')
    expect(mail.html).toContain('Happy birthday &amp; cheers')
    expect(mail.text).toContain('Hi <Ana>')
  })

  it('lists discounts and the total', () => {
    const mail = orderEmail({ order, site })
    expect(mail.text).toContain('Mixed six −10%: -€14.40')
    expect(mail.text).toContain('Promo HARVEST10: -€12.96')
    expect(mail.text).toContain('Total: €126.54')
  })

  it('confirms a paid order', () => {
    const mail = orderEmail({ order, site })
    expect(mail.subject).toBe('Your Lees & Leaf order LL-TEST1')
    expect(mail.text).toContain('It’s paid')
  })
})
