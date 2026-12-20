'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { buildConfig } = require('../lib/routing.cjs');

const profile = {
  dns: ['10.0.0.1', '2001:db8::1'],
  proxy: {
    type: 'wireguard',
    name: 'TORCH',
    ip: '10.0.0.2/32',
    server: '192.0.2.1',
    port: 51820,
    'private-key': Buffer.alloc(32, 1).toString('base64'),
    'public-key': Buffer.alloc(32, 2).toString('base64'),
  },
};
const dual = { ...profile, proxy: { ...profile.proxy, ipv6: '2001:db8::2/128' } };
const mac = [
  { kind: 'folder', path: '/Applications/Discord.app/' },
  { kind: 'file', path: '/Users/test/a [2]+, (3).bin' },
];
const win = [
  { kind: 'folder', path: 'C:/Папка/Discord/' },
  { kind: 'file', path: 'C:\\Test (x86)\\a [2]+, (3).exe' },
];

test('Selected mode sends only literal paths to the VPN, with a final direct rule', () => {
  const config = buildConfig(profile, { mode: 'selected', apps: mac }, 'darwin');
  assert.equal(config['find-process-mode'], 'strict');
  assert.deepEqual(config.rules, [
    'PROCESS-PATH-REGEX,(?-i)^/Applications/Discord\\.app/,TORCH',
    'PROCESS-PATH-REGEX,(?-i)^/Users/test/a \\[2\\]\\+\\x2c \\(3\\)\\.bin\\z,TORCH',
    'MATCH,DIRECT',
  ]);
  assert.equal(config.tun['dns-mode'], 'native');
  assert.deepEqual(config.dns['direct-nameserver'], ['system']);
  assert.deepEqual(config.proxies[0].dns, ['10.0.0.1']);
  assert.equal(config.proxies[0]['remote-dns-resolve'], true);
  assert.equal(config.proxies[0].udp, true);
  assert.equal(profile.proxy.udp, undefined);
});

test('Full mode keeps all traffic rules and non-address DNS queries on TORCH', () => {
  const config = buildConfig(dual, { mode: 'all', apps: win }, 'win32');
  assert.deepEqual(config.rules, ['MATCH,TORCH']);
  assert.equal(config['find-process-mode'], 'off');
  assert.equal(config.tun['dns-mode'], 'hijack');
  assert.equal(config.tun['strict-route'], true);
  assert.equal(config.tun['disable-icmp-forwarding'], true);
  assert.deepEqual(config.dns.nameserver, ['udp://10.0.0.1:53#TORCH', 'udp://[2001:db8::1]:53#TORCH']);
  assert.deepEqual(config.dns['proxy-server-nameserver'], ['system']);
  assert.equal(config.ipv6, true);
  assert.equal(config['allow-lan'], false);
  assert.equal(config.dns['fallback-filter'].geoip, false);
  assert.equal(config.dns.listen, undefined);
  for (const key of ['port', 'mixed-port', 'socks-port', 'external-controller'])
    assert.equal(config[key], undefined);
});

test('Missing DNS uses in-tunnel resolvers, mismatched DNS is reported', () => {
  const make = (dns) => buildConfig({ ...profile, dns }, { mode: 'all' }, 'darwin');
  assert.deepEqual(make([]).proxies[0].dns, ['1.1.1.1', '8.8.8.8']);
  assert.throws(() => make(['2001:db8::1']), /DNS/);
});

test('Invalid selections never fall back to a different mode or widen to the disk root', () => {
  const selected = (path, platform = 'win32', kind = 'folder') =>
    buildConfig(profile, { mode: 'selected', apps: [{ path, kind }] }, platform);
  for (const path of [
    'C:\\',
    'C:folder',
    'C:/Tools/../',
    'D:/foo\n',
    '\\\\server\\share',
    'app.exe',
    'C:/a:b.exe',
  ]) {
    assert.throws(() => selected(path));
  }
  for (const path of ['/', '/usr/../', 'Apps/foo']) assert.throws(() => selected(path, 'darwin'));
  assert.throws(() => selected('C:/test.bin', 'win32', 'file'));
  assert.throws(() => selected('C:/test.exe', 'win32', 'unknown'));
  assert.throws(() => buildConfig(profile, { mode: 'selected', apps: [] }, 'win32'));
  assert.throws(() => buildConfig(profile, { mode: 'typo', apps: win }, 'win32'));
});

// Run against the same parser and regexp2 matcher as the packaged helper.
// --check only parses and matches supplied paths. It never creates a TUN.
if (process.env.TORCH_CORE) {
  function check(platform, settings, paths) {
    const input = JSON.stringify(buildConfig(dual, settings, platform));
    return execFileSync(process.env.TORCH_CORE, ['--check', ...paths], {
      input,
      encoding: 'utf8',
      timeout: 10000,
    })
      .trim()
      .split(/\r?\n/);
  }

  test('Mihomo matches Windows app updates, case differences and recursive folders', () => {
    const paths = [
      'c:\\папка\\DISCORD\\app-1.0.2\\Discord.exe',
      'C:\\Папка\\Discord\\helper.exe',
      'C:\\Папка\\Discord-old\\Discord.exe',
      'D:\\Папка\\Discord\\Discord.exe',
      win[1].path,
      win[1].path + '.bak',
      win[1].path.replace(', ', ','),
      '',
    ];
    assert.deepEqual(check('win32', { mode: 'selected', apps: win }, paths), [
      'TORCH',
      'TORCH',
      'DIRECT',
      'DIRECT',
      'TORCH',
      'DIRECT',
      'DIRECT',
      'DIRECT',
    ]);
    assert.deepEqual(
      check('win32', { mode: 'all' }, paths),
      paths.map(() => 'TORCH'),
    );
  });

  test('Mihomo matches macOS bundle helpers and literal file paths only', () => {
    const paths = [
      '/Applications/Discord.app/Contents/MacOS/Discord',
      '/Applications/Discord.app/Contents/Frameworks/Helper.app/Contents/MacOS/Helper',
      '/Applications/Discord.app.old/Contents/MacOS/Discord',
      '/Applications/discord.app/Contents/MacOS/Discord',
      mac[1].path,
      mac[1].path + '1',
      '/Users/test/a 2, 3.bin',
      '',
    ];
    assert.deepEqual(check('darwin', { mode: 'selected', apps: mac }, paths), [
      'TORCH',
      'TORCH',
      'DIRECT',
      'DIRECT',
      'TORCH',
      'DIRECT',
      'DIRECT',
      'DIRECT',
    ]);
    assert.deepEqual(
      check('darwin', { mode: 'all' }, paths),
      paths.map(() => 'TORCH'),
    );
  });
}
