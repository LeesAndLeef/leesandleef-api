import type { HumanCheck } from './humanCheck.adapter.ts'

export function createNoHumanCheck(): HumanCheck {
  return {
    name: 'off',
    async verify() {
      return 'passed'
    },
  }
}
