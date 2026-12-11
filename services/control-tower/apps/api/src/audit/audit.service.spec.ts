import { removeSecrets } from './audit.service.js';

describe('removeSecrets', () => {
  it('drops password, token, hash and secret fields at any depth', () => {
    expect(
      removeSecrets({
        email: 'a@example.com',
        password: 'x',
        passwordHash: 'y',
        nested: { tokenHash: 'z', clientSecret: 'k', name: 'kept' },
        list: [{ resetToken: 't', id: 1 }],
        sessionId: 7,
      }),
    ).toEqual({
      email: 'a@example.com',
      nested: { name: 'kept' },
      list: [{ id: 1 }],
      sessionId: 7,
    });
  });

  it('turns dates into text', () => {
    expect(removeSecrets({ lockedUntil: new Date('2026-11-12T00:00:00Z') })).toEqual({
      lockedUntil: '2026-11-12T00:00:00.000Z',
    });
  });
});
