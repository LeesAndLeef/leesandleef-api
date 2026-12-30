import { defineConfig } from 'vitest/config'
import { readConfigFile } from './src/config/configFile.ts'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    env: { DATABASE_URL: String(readConfigFile().databaseUrl ?? '') },
    fileParallelism: false,
  },
})
