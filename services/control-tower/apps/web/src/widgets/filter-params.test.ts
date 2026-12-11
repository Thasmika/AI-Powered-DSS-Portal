import { describe, expect, it } from 'vitest';
import { withQuery } from './filter-params.ts';

describe('withQuery', () => {
  it('leaves out empty values', () => {
    expect(withQuery('/reports/register', { state: 'IN_WORKFLOW', warehouseId: null })).toBe(
      '/reports/register?state=IN_WORKFLOW',
    );
  });

  it('keeps numbers and gives the bare path when nothing is set', () => {
    expect(withQuery('/reports/drill', { warehouseId: 3, stageNo: 5 })).toBe(
      '/reports/drill?warehouseId=3&stageNo=5',
    );
    expect(withQuery('/reports/oversla', { warehouseId: undefined, clientId: '' })).toBe(
      '/reports/oversla',
    );
  });
});
