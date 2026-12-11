import { config } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Load the single .env file at the project root
config({ path: '../../.env' });

const url = process.env.DATABASE_URL;
if (!url) throw new Error('Cannot resolve environment variable: DATABASE_URL.');

// A file: address = SQLite (Module 3 of the DSS Portal): its own schema copy and migrations.
// Everything else is MySQL, the master schema (scripts/make-sqlite-schema.mjs makes the copy).
const sqlite = url.startsWith('file:');

export default defineConfig({
  schema: sqlite ? 'prisma/sqlite/schema.prisma' : 'prisma/schema.prisma',
  migrations: {
    path: sqlite ? 'prisma/sqlite/migrations' : 'prisma/migrations',
  },
  datasource: {
    url,
    ...(process.env.SHADOW_DATABASE_URL ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL } : {}),
  },
});
