import { describe, expect, it } from 'vitest';
import { checkStageDetails } from './stage-details.js';

const NOW = new Date('2026-11-19T06:00:00Z');

describe('checkStageDetails (A-60)', () => {
  it('needs every field of the stage and keeps only those fields', () => {
    expect(checkStageDetails('CLIENT_CONFIRMATION', false, { sentOn: '2026-11-18' }, NOW)).toEqual({
      ok: false,
      message: 'Fill in "Date of the client response"',
    });
    expect(
      checkStageDetails(
        'VALIDATION',
        false,
        { agreementReference: ' Schedule 2 ', addendumDate: '2026-11-18' },
        NOW,
      ),
    ).toEqual({ ok: true, details: { agreementReference: 'Schedule 2' } });
  });

  it('a General SOP stage 2 records no agreement reference (A-09)', () => {
    expect(checkStageDetails('VALIDATION', true, undefined, NOW)).toEqual({
      ok: true,
      details: null,
    });
  });

  it('refuses a day that does not exist', () => {
    const result = checkStageDetails(
      'ADDENDUM',
      false,
      { addendumReference: 'ADD-7', addendumDate: '2026-02-30' },
      NOW,
    );
    expect(result).toEqual({ ok: false, message: '"Addendum date" is not a real date' });
  });

  it('refuses a future date but accepts today in Sri Lanka time', () => {
    const ack = (acknowledgedOn: string) =>
      checkStageDetails(
        'SITE_ACKNOWLEDGEMENT',
        false,
        { acknowledgedName: 'A', acknowledgedOn },
        NOW,
      );
    expect(ack('2026-11-20')).toEqual({
      ok: false,
      message: '"Date of acknowledgement" cannot be in the future',
    });
    expect(ack('2026-11-19')).toMatchObject({ ok: true });
  });

  it('refuses a client response dated before the SOP was sent', () => {
    const result = checkStageDetails(
      'CLIENT_CONFIRMATION',
      false,
      { sentOn: '2026-11-18', respondedOn: '2026-11-17' },
      NOW,
    );
    expect(result).toEqual({
      ok: false,
      message: 'The client cannot respond before the SOP was sent',
    });
  });
});
