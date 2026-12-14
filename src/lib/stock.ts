import type { CartItem } from '../types/content.ts'

const stockLeft = (item: CartItem) => {
  if (item.kind === 'wine') return item.vintage.left
  if (item.kind === 'oil') return item.size.left
  return undefined
}

export const isAvailable = (item: CartItem | undefined, qty: number) =>
  item !== undefined && (stockLeft(item) ?? Number.POSITIVE_INFINITY) >= qty
