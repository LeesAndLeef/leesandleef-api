import { existsSync, readFileSync } from 'node:fs'

export const CONFIG_FILE = 'secrets/config.json'

export function readConfigFile(): Record<string, unknown> {
  if (!existsSync(CONFIG_FILE)) return {}
  try {
    return JSON.parse(readFileSync(CONFIG_FILE, 'utf8'))
  } catch {
    throw new Error(`${CONFIG_FILE} is not valid JSON. Decrypt it again, see "Config" in the README.`)
  }
}
