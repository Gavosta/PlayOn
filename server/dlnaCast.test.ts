import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DlnaSoapError,
  buildDlnaProbeDiagnostic,
  castToDlnaRenderer,
  getPrivateIpv4Interfaces,
  isRemoteClientIp,
  normalizeDlnaServerUrl,
  parseUpnpDeviceDescription,
  parseUpnpTime,
  probeDlnaHost,
  resolveAutoDlnaServerUrl,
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

test('resolveAutoDlnaServerUrl automatically selects best private LAN address from host or lanUrls', () => {
  assert.equal(
    resolveAutoDlnaServerUrl({
      requestedServerUrl: '',
      lanUrls: ['http://169.254.10.20:3000', 'http://192.168.2.50:3000'],
      requestHostHeader: 'mon-tunnel.example.com',
      port: 3000,
    }),
    'http://192.168.2.50:3000'
  );
  assert.equal(
    resolveAutoDlnaServerUrl({
      requestedServerUrl: '',
      lanUrls: ['http://192.168.2.50:3000'],
      requestHostHeader: '192.168.2.55:3000',
      port: 3000,
    }),
    'http://192.168.2.55:3000'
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

test('UPnP parser accepts LG webOS DLNA XML with different control port on the same TV IP, namespaces, CDATA, and nested devices', () => {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<root xmlns="urn:schemas-upnp-org:device-1-0" xmlns:u="urn:schemas-upnp-org:device-1-0">
  <u:URLBase>http://192.168.1.60:1565/</u:URLBase>
  <u:device>
    <u:friendlyName>Root TV Hub</u:friendlyName>
    <u:UDN>uuid:root-000</u:UDN>
    <u:deviceList>
      <u:device>
        <u:deviceType>urn:schemas-upnp-org:device:MediaRenderer:2</u:deviceType>
        <u:friendlyName><![CDATA[[LG] webOS TV OLED55]]></u:friendlyName>
        <u:modelName>OLED55C3PUA</u:modelName>
        <u:UDN>uuid:lg-dmr-123</u:UDN>
        <u:serviceList>
          <u:service>
            <u:serviceType>urn:schemas-upnp-org:service:AVTransport:2</u:serviceType>
            <u:controlURL>/AVTransport/control</u:controlURL>
          </u:service>
        </u:serviceList>
      </u:device>
    </u:deviceList>
  </u:device>
</root>`;
  const parsed = parseUpnpDeviceDescription(xml, 'http://192.168.1.60:1564/dmr');
  assert.ok(parsed.dlna);
  assert.equal(parsed.dlna.name, '[LG] webOS TV OLED55');
  assert.equal(parsed.dlna.model, 'OLED55C3PUA');
  assert.equal(parsed.dlna.host, '192.168.1.60');
  assert.equal(parsed.dlna.protocol, 'dlna');
  assert.equal(parsed.dlna.serviceType, 'urn:schemas-upnp-org:service:AVTransport:2');
});

test('UPnP parser rejects cross-host controlURL to prevent SSRF', () => {
  const xml = `<root><device><friendlyName>Evil</friendlyName><serviceList><service>
    <serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
    <controlURL>http://192.168.1.99:8080/ctrl</controlURL>
  </service></serviceList></device></root>`;
  const parsed = parseUpnpDeviceDescription(xml, 'http://192.168.1.60:1564/dmr');
  assert.equal(parsed.dlna, null);
});

test('UPnP parser extracts LG webOS descriptor hint when DIAL or webOS XML omits AVTransport', () => {
  const xml = `<root><device>
    <deviceType>urn:lge-com:device:webos-tv:1</deviceType>
    <friendlyName>[LG] Salon C2</friendlyName>
    <manufacturer>LG Electronics</manufacturer>
    <modelName>LG Smart TV</modelName>
    <UDN>uuid:lg-webos-dial-456</UDN>
  </device></root>`;
  const parsed = parseUpnpDeviceDescription(xml, 'http://192.168.1.60:1970/');
  assert.equal(parsed.dlna, null);
  assert.ok(parsed.lgWebosHint);
  assert.equal(parsed.lgWebosHint.host, '192.168.1.60');
  assert.equal(parsed.lgWebosHint.name, '[LG] Salon C2');
});

test('Manual TV IP probe rejects public or invalid IP addresses', async () => {
  await assert.rejects(() => probeDlnaHost('8.8.8.8'), /adresse IP locale valide/);
  await assert.rejects(() => probeDlnaHost('not-an-ip'), /adresse IP locale valide/);
});

test('parseUpnpTime parses HH:MM:SS and fractional UPnP timestamps safely', () => {
  assert.equal(parseUpnpTime('00:00:00'), 0);
  assert.equal(parseUpnpTime('01:02:03'), 3723);
  assert.equal(parseUpnpTime('00:45:12.500'), 2712);
  assert.equal(parseUpnpTime('NOT_IMPLEMENTED'), 0);
  const err = new DlnaSoapError('Le téléviseur a refusé la commande DLNA (701).', 500, '701');
  assert.equal(err.code, '701');
  assert.equal(err.status, 500);
});

test('isRemoteClientIp distinguishes LAN, loopback, Tailscale, and public IPs', () => {
  assert.equal(isRemoteClientIp('127.0.0.1'), false);
  assert.equal(isRemoteClientIp('::1'), false);
  assert.equal(isRemoteClientIp('local'), false);
  assert.equal(isRemoteClientIp('192.168.2.15'), false);
  assert.equal(isRemoteClientIp('::ffff:192.168.2.15'), false);
  assert.equal(isRemoteClientIp('100.88.12.5'), true);
  assert.equal(isRemoteClientIp('203.0.113.42'), true);
});

test('buildDlnaProbeDiagnostic produces targeted hints for LG, remote, and subnet mismatches', () => {
  const lgDiag = buildDlnaProbeDiagnostic({
    targetHost: '192.168.2.25',
    clientIp: '192.168.2.10',
    hostLanIps: ['192.168.2.12'],
    sawLgDevice: true,
  });
  assert.equal(lgDiag.code, 'lg_connect_disabled');
  assert.match(lgDiag.message, /LG Connect Apps/);

  const remoteDiag = buildDlnaProbeDiagnostic({
    targetHost: '192.168.2.25',
    clientIp: '203.0.113.42',
    hostLanIps: ['192.168.1.50'],
    sawLgDevice: false,
  });
  assert.equal(remoteDiag.code, 'remote_client');
  assert.match(remoteDiag.message, /distance/);

  const subnetDiag = buildDlnaProbeDiagnostic({
    targetHost: '192.168.2.25',
    clientIp: '192.168.1.20',
    hostLanIps: ['192.168.1.50'],
    sawLgDevice: false,
  });
  assert.equal(subnetDiag.code, 'subnet_mismatch');
  assert.match(subnetDiag.message, /même réseau/);

  const localDiag = buildDlnaProbeDiagnostic({
    targetHost: '192.168.2.25',
    clientIp: '192.168.2.10',
    hostLanIps: ['192.168.2.12'],
    sawLgDevice: false,
  });
  assert.equal(localDiag.code, 'no_service');
  assert.match(localDiag.message, /UDP 1900/);
});
