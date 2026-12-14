export type PaymentInstructions = { method: 'stripe'; clientSecret: string } | { method: 'none' }
