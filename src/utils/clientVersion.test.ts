import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAutoLocalServerUrl } from './clientVersion';

test('resolveAutoLocalServerUrl prefers matching TV subnet and ignores public or localhost origins', () => {
  assert.equal(
    resolveAutoLocalServerUrl(
      ['http://172.25.0.1:3000', 'http://192.168.2.50:3000'],
      'https://monserveur.example.com',
      '192.168.2.120'
    ),
    'http://192.168.2.50:3000'
  );

  assert.equal(
    resolveAutoLocalServerUrl(
      ['http://169.254.12.34:3000', 'http://192.168.1.88:3000'],
      'http://localhost:3000'
    ),
    'http://192.168.1.88:3000'
  );

  assert.equal(
    resolveAutoLocalServerUrl(
      ['http://192.168.2.51:3000', 'http://192.168.2.50:3000'],
      'http://192.168.2.50:3000',
      '192.168.2.120'
    ),
    'http://192.168.2.50:3000'
  );
});
