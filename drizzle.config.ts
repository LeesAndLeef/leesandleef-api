import { defineConfig } from 'drizzle-kit'
import { readConfigFile } from './src/config/configFile.ts'

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  casing: 'snake_case',
  dbCredentials: { url: String(readConfigFile().databaseUrl ?? '') },
})
