/**
 * Inserts rows one by one and skips any that would break a unique index (for example a dedupeKey
 * that already exists). Same result as createMany({ skipDuplicates: true }), which SQLite does not
 * have, so it works on MySQL and on SQLite (Module 3 of the DSS Portal). Returns how many were added.
 * Inside a transaction a skipped row undoes only its own insert, on both databases.
 */
export async function insertNew<Row>(
  model: { create(args: { data: Row }): Promise<unknown> },
  rows: Row[],
): Promise<number> {
  let added = 0;
  for (const data of rows) {
    try {
      await model.create({ data });
      added += 1;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  return added;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}
