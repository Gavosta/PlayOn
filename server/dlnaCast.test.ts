import assert from 'node:assert/strict';
import test from 'node:test';
import {
  castToDlnaRenderer,
  getPrivateIpv4Interfaces,
  normalizeDlnaServerUrl,
} from './dlnaCast.ts';

test('DLNA playback accepts a private LAN server URL', () => {
  assert.equal(
    normalizeDlnaServerUrl('http://192.168.1.25:3000/'),
    'http://192.168.1.25:3000'
  );
});

test('DLNA playback rejects non-local or HTTPS server URLs', () => {
  assert.throws(
    () => normalizeDlnaServerUrl('http://example.com'),
    /adresse HTTP locale/
  );
  assert.throws(
    () => normalizeDlnaServerUrl('https://192.168.1.25:3000'),
    /adresse HTTP locale/
  );
});

test('DLNA interface discovery returns active private IPv4 adapters only', () => {
  const interfaces = getPrivateIpv4Interfaces({
    lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }],
    'Wi-Fi': [
      { address: 'fe80::1', netmask: 'ffff::', family: 'IPv6', mac: '00:11:22:33:44:55', internal: false, scopeid: 0, cidr: 'fe80::1/64' },
      { address: '192.168.1.42', netmask: '255.255.255.0', family: 'IPv4', mac: '00:11:22:33:44:55', internal: false, cidr: '192.168.1.42/24' },
    ],
    Tailscale: [
      { address: '100.88.12.5', netmask: '255.192.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '100.88.12.5/10' },
    ],
    Docker: [
      { address: '172.17.0.1', netmask: '255.255.0.0', family: 'IPv4', mac: '02:42:ac:11:00:01', internal: false, cidr: '172.17.0.1/16' },
    ],
  });
  assert.deepEqual(interfaces, ['192.168.1.42', '172.17.0.1']);
});

test('DLNA playback does not send commands to an undiscovered renderer', async () => {
  await assert.rejects(
    castToDlnaRenderer({
      deviceId: 'a'.repeat(24),
      mediaUrl: 'http://192.168.1.25:3000/api/stream/movie',
      title: 'Film',
      mimeType: 'video/mp4',
    }),
    /Téléviseur introuvable/
  );
});
