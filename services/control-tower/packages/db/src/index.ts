import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from './generated/prisma/client.js';

// Re-export everything Prisma generates (table types, enums, PrismaClient)
export * from './generated/prisma/client.js';

/**
 * Creates a database client from a connection URL:
 *   mysql://user:password@127.0.0.1:3306/database   MySQL 8 (the Control Tower's own servers)
 *   file:C:/path/control-tower.db                    SQLite (Module 3 of the DSS Portal)
 * The client must be built for the same kind of database (see prisma.config.ts).
 */
export function createPrismaClient(databaseUrl: string): PrismaClient {
  if (isSqliteUrl(databaseUrl)) {
    // Waits up to 15 s when the API and the worker write at the same moment, instead of failing.
    const adapter = new PrismaBetterSqlite3({ url: sqlitePath(databaseUrl), timeout: 15_000 });
    return new PrismaClient({ adapter });
  }

  const url = new URL(databaseUrl);

  const adapter = new PrismaMariaDb({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ''),
    connectionLimit: 10,
    // Needed for MySQL 8's default login method on a non-HTTPS local connection.
    // Production will use an encrypted connection instead (BRS section 6).
    allowPublicKeyRetrieval: true,
  });

  return new PrismaClient({ adapter });
}

/** True for a SQLite address (file:...). */
export function isSqliteUrl(databaseUrl: string): boolean {
  return databaseUrl.startsWith('file:');
}

/** The file of a SQLite address: file:C:/data/m3/control-tower.db -> C:/data/m3/control-tower.db */
export function sqlitePath(databaseUrl: string): string {
  return databaseUrl.replace(/^file:(\/\/)?/, '');
}
