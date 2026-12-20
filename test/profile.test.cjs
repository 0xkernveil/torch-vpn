'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { deflateSync } = require('node:zlib');
const { parseProfile } = require('../lib/profile.cjs');

const key = (n) => Buffer.alloc(32, n).toString('base64');
const ini = `[Interface]
Address = 10.1.0.2/32
PrivateKey = ${key(1)}
DNS = 192.0.2.1, 198.51.100.1
[Peer]
PublicKey = ${key(2)}
PresharedKey = ${key(3)}
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = vpn.example.org:51280
PersistentKeepalive = 25`;
const awg = ini.replace(
  '[Peer]',
  `Jc = 3
Jmin = 15
Jmax = 25
S1 = 30
S2 = 44
H1 = 12345678
H2 = 12345679
H3 = 12345680
H4 = 3976543210
[Peer]`,
);

function link(profile, length) {
  const payload = Buffer.from(JSON.stringify(profile));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(length ?? payload.length);
  return 'vpn://' + Buffer.concat([size, deflateSync(payload)]).toString('base64url');
}

test('WireGuard with comments, CRLF, multiple IPs and brackets around endpoint', () => {
  const profile = parseProfile(
    '\uFEFF# profile\n' +
      ini
        .replace('10.1.0.2/32', '10.1.0.2/32, fd00::a/128')
        .replace('[Peer]', 'MTU = 1376 # bytes\n[Peer]')
        .replace('vpn.example.org', '[2001:db8::1]')
        .replaceAll('\n', '\r\n'),
  );
  const dns = ['192.0.2.1', '198.51.100.1'];
  assert.deepEqual(profile, {
    protocol: 'WireGuard',
    host: '2001:db8::1',
    port: 51280,
    dns,
    proxy: {
      name: 'TORCH',
      type: 'wireguard',
      server: '2001:db8::1',
      port: 51280,
      udp: true,
      ip: '10.1.0.2/32',
      ipv6: 'fd00::a/128',
      mtu: 1376,
      'persistent-keepalive': 25,
      'private-key': key(1),
      'public-key': key(2),
      'pre-shared-key': key(3),
      'remote-dns-resolve': true,
      dns,
    },
  });
});

test('bare WireGuard without optional settings', () => {
  const cfg = ini
    .replace(/^(DNS|PresharedKey|PersistentKeepalive).*$/gm, '')
    .replace('vpn.example.org', '203.0.113.1');
  const profile = parseProfile(cfg);
  assert.deepEqual(profile.dns, []);
  assert.equal(profile.proxy['remote-dns-resolve'], undefined);
  assert.equal(profile.proxy['pre-shared-key'], undefined);
  assert.equal(profile.proxy['persistent-keepalive'], undefined);
});

test('AmneziaWG legacy and 1.5 exports preserve the old protocol', () => {
  const legacy = parseProfile(awg);
  assert.equal(legacy.protocol, 'AmneziaWG');
  assert.equal(legacy.proxy['amnezia-wg-option'].h4, '3976543210');
  const config = awg.replace('[Peer]', 'I1=<r 32>\nJ1=<t>\nItime=15\n[Peer]');
  const root = {
    containers: [{ container: 'amnezia-awg', awg: { protocol_version: '1.5', last_config: { config } } }],
  };
  const options = parseProfile(link(root)).proxy['amnezia-wg-option'];
  assert.equal(options.i1, '<r 32>');
  assert.equal(options.j1, '<t>');
  assert.equal(options.itime, 15);
  assert.equal(options.version, undefined);
});

test('Qt export with last_config, DNS placeholders and AmneziaWG 2 parameters', () => {
  const config = awg
    .replace('192.0.2.1, 198.51.100.1', '$PRIMARY_DNS, $SECONDARY_DNS')
    .replace('3976543210', '3976543210-4000000000')
    .replace('[Peer]', 'I1 = <r 2><b 0xaaff>\nS3=22\nS4=8\n[Peer]');
  const container = 'amnezia-awg2';
  const root = {
    dns1: '10.1.0.1',
    dns2: '2001:db8::1',
    defaultContainer: container,
    containers: [
      { container: 'amnezia-openvpn' },
      {
        container,
        awg: {
          protocol_version: '2',
          last_config: JSON.stringify({ config, mtu: '1376', RandomTrailers: 'off' }),
        },
      },
    ],
  };
  const profile = parseProfile(link(root));
  assert.equal(profile.protocol, 'AmneziaWG');
  assert.equal(profile.proxy.mtu, 1376);
  assert.deepEqual(profile.dns, [root.dns1, root.dns2]);
  assert.deepEqual(profile.proxy['amnezia-wg-option'], {
    jc: 3,
    jmin: 15,
    jmax: 25,
    s1: 30,
    s2: 44,
    s3: 22,
    s4: 8,
    h1: '12345678',
    h2: '12345679',
    h3: '12345680',
    h4: '3976543210-4000000000',
    i1: '<r 2><b 0xaaff>',
  });
  assert.deepEqual(parseProfile(JSON.stringify(root)), profile);
});

test('uncompressed vpn:// and individually serialized client fields', () => {
  const last = {
    hostName: 'vpn.example.org',
    port: 51280,
    client_ip: '10.1.0.2/32',
    client_priv_key: key(1),
    server_pub_key: key(2),
    psk_key: key(3),
    persistent_keep_alive: '25',
    allowed_ips: ['0.0.0.0/0', '::/0'],
  };
  const root = {
    dns1: '192.0.2.1',
    dns2: '198.51.100.1',
    containers: [{ container: 'amnezia-wireguard', wireguard: { last_config: last } }],
  };
  assert.deepEqual(
    parseProfile('vpn://' + Buffer.from(JSON.stringify(root)).toString('base64url')),
    parseProfile(ini),
  );
});

test('AmneziaWG 3.1 uses Mihomo version 3 and samples one keepalive interval', () => {
  const config = awg
    .replace(
      '[Peer]',
      `S3 = 16
S4 = 20
HeaderProtectionKey = ${key(4)}
ContentPaddingAddition = 10-100
RekeyAfterTime = 100-120
RekeyTimeout = 3-7
RejectAfterTime = 150-180
KeepaliveTimeout = 5-15
MaxHandshakeAttempts = 15-20
RandomTrailers = on
DisableCookies = on
[Peer]`,
    )
    .replace('PersistentKeepalive = 25', 'PersistentKeepalive = 25-35');
  assert.throws(() => parseProfile(config.replace('S3 = 16', 'S3 = 8')), /S3/);
  const { proxy } = parseProfile(config);
  const options = proxy['amnezia-wg-option'];
  assert.equal(options.version, 3);
  assert.equal(options['header-protection-key'], key(4));
  assert.equal(options['random-trailers'], true);
  assert.equal(options['disable-cookies'], true);
  assert.equal(options['keepalive-timeout'], '5-15');
  assert.ok(proxy['persistent-keepalive'] >= 25 && proxy['persistent-keepalive'] <= 35);
});

test('rejects invalid keys, partial routes, extra peers, script fields and proxy injection', () => {
  for (const text of [
    '',
    null,
    {},
    ini.replace(key(1), 'bad'),
    ini.replace(key(2), key(0)),
    ini + '\n[Peer]',
    ini + '\nPublicKey=' + key(4),
    ini.replace('0.0.0.0/0', '10.0.0.0/8'),
    ini.replace('51280', '65536'),
    ini.replace('10.1.0.2/32', '10.1.0.2/33'),
    ini.replace('vpn.example.org', 'host.invalid,REJECT'),
    ini.replace('192.0.2.1', 'https://dns.invalid'),
    ini.replace('[Peer]', 'PostUp = secret\n[Peer]'),
    awg.replace('12345678', '12345679'),
    awg.replace('3976543210', '4294967296'),
    awg.replace('12345678', '12345678-100'),
    awg.replace('[Peer]', 'I1=<r -1>\n[Peer]'),
    link({ containers: [{ container: 'amnezia-awg', awg: { last_config: { config: ini } } }] }),
    link({
      containers: [
        { container: 'amnezia-awg', awg: { last_config: { config: awg, I1: '<r 4>\npublic_key=secret' } } },
      ],
    }),
    link({ containers: [{ container: 'amnezia-xray' }] }),
    link({ api_key: 'secret' }),
    link({ password: 'secret' }),
    'vpn://invalid!',
    'vpn://' + Buffer.from('{"secret":secret}').toString('base64url'),
    link({ a: 'x'.repeat(600000) }, 100),
    link({ a: 'b' }, 4),
  ]) {
    assert.throws(
      () => parseProfile(text),
      (error) => {
        assert.match(error.message, /[а-яА-Я]/);
        assert.ok(!error.message.includes('secret') && !error.message.includes(key(1)));
        return true;
      },
    );
  }
});
