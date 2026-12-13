import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deriveUsernameFromDisplayName,
  findAuthenticatedLoginUser,
} from './authLookup.ts';

test('deriveUsernameFromDisplayName sanitizes accents and spaces and avoids collisions', () => {
  assert.equal(deriveUsernameFromDisplayName('Élodie Martin', []), 'elodie.martin');
  assert.equal(deriveUsernameFromDisplayName('Jo', []), 'jo_usr');
  assert.equal(
    deriveUsernameFromDisplayName('Julien', ['julien', 'julien.2']),
    'julien.3'
  );
});

test('findAuthenticatedLoginUser matches by username or displayName', () => {
  const users = [
    {
      id: '1',
      username: 'julien.martin',
      displayName: 'Julien Martin',
      salt: 's1',
      passwordHash: 'secret123',
    },
    {
      id: '2',
      username: 'elodie',
      displayName: 'Élodie',
      salt: 's2',
      passwordHash: 'pass456',
    },
  ];
  const verify = (pw: string, _salt: string, hash: string) => pw === hash;

  assert.equal(findAuthenticatedLoginUser(users, 'julien.martin', 'secret123', verify)?.id, '1');
  assert.equal(findAuthenticatedLoginUser(users, 'Julien Martin', 'secret123', verify)?.id, '1');
  assert.equal(findAuthenticatedLoginUser(users, 'Elodie', 'pass456', verify)?.id, '2');
  assert.equal(findAuthenticatedLoginUser(users, 'Julien Martin', 'wrong', verify), null);
});
