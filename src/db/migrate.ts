import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { settings } from '../config/settings.ts'
import { createDb } from './client.ts'

const { db, pool } = createDb(settings.databaseUrl)
await migrate(db, { migrationsFolder: 'drizzle' })
await pool.end()
console.log('Migrations applied')
