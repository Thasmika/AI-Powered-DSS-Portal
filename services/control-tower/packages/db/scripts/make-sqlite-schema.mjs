/**
 * Makes prisma/sqlite/schema.prisma from prisma/schema.prisma (MySQL, the master copy).
 * Module 3 of the DSS Portal keeps its data in one SQLite file; everything else stays MySQL.
 * The only differences: provider "sqlite" and no MySQL column types (@db.VarChar(...) etc.).
 *
 *   node scripts/make-sqlite-schema.mjs          after every change to prisma/schema.prisma
 * then make the matching SQLite migration (see README "Module 3 of the DSS Portal").
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const master = readFileSync(join(root, 'prisma', 'schema.prisma'), 'utf8');

const sqlite = master
  .replace('output              = "../src/generated/prisma"', 'output              = "../../src/generated/prisma"')
  .replace(/provider = "mysql"/, 'provider = "sqlite"')
  .replace(/[ \t]*@db\.\w+(\([^)]*\))?/g, '');

if (sqlite.includes('@db.') || !sqlite.includes('provider = "sqlite"') || !sqlite.includes('"../../src/generated/prisma"')) {
  throw new Error('prisma/schema.prisma changed shape: update make-sqlite-schema.mjs');
}

const header = '// GENERATED from ../schema.prisma by scripts/make-sqlite-schema.mjs: do not edit by hand.\n\n';
mkdirSync(join(root, 'prisma', 'sqlite'), { recursive: true });
writeFileSync(join(root, 'prisma', 'sqlite', 'schema.prisma'), header + sqlite);
console.log('Wrote prisma/sqlite/schema.prisma');
