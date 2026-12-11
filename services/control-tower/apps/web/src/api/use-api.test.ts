import { describe, expect, it } from 'vitest';
import { createUserRequestSchema } from '@dss/shared';
import { issuesFromZod } from './use-api.ts';

describe('issuesFromZod', () => {
  it('names the fields the same way as the API', () => {
    const result = createUserRequestSchema.safeParse({
      email: 'not-an-email',
      fullName: ' ',
      teamKey: 'DSS',
      roleKeys: [],
      warehouseIds: [],
    });
    expect(result.success).toBe(false);
    const fields = issuesFromZod(result.error!).map((i) => i.field);
    expect(fields).toEqual(expect.arrayContaining(['email', 'fullName', 'roleKeys']));
  });
});
