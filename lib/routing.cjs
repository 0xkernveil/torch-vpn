'use strict';

const { isIP } = require('node:net');
const { win32, posix } = require('node:path');

// Mihomo uses regexp2 with IgnoreCase and trims whitespace around commas in
// rule payloads. Treat every path as a literal, including commas and spaces.
function processRule(app, windows) {
  const { kind, path } = app ?? {};
  const file = kind === 'file';
  const paths = windows ? win32 : posix;
  if (
    (!file && kind !== 'folder') ||
    typeof path !== 'string' ||
    /[\x00-\x1f]/.test(path) ||
    !(windows ? /^[a-z]:[\\/][^:]*$/i.test(path) : paths.isAbsolute(path)) ||
    path.split(windows ? /[\\/]/ : '/').includes('..') ||
    (windows && file && !/\.exe$/i.test(path))
  ) {
    throw new Error('Проверьте полный путь к приложению или папке.');
  }
  const normalized = paths.normalize(path);
  if (normalized === paths.parse(normalized).root) throw new Error('Выберите папку внутри диска.');
  const literal = normalized
    .replace(windows ? /\\$/ : /\/$/, '')
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replaceAll(',', '\\x2c');
  // A directory must end with a separator. "Discord-old" is a different tree.
  const boundary = file ? '\\z' : windows ? '\\\\' : '/';
  return `PROCESS-PATH-REGEX,${windows ? '' : '(?-i)'}^${literal}${boundary},TORCH`;
}

function tunnelDNS({ dns, proxy }) {
  // A server with only IPv4 inside the tunnel cannot reach an IPv6 resolver.
  if (!dns.length)
    return proxy.ip ? ['1.1.1.1', '8.8.8.8'] : ['2606:4700:4700::1111', '2001:4860:4860::8888'];
  const servers = dns.filter((ip) =>
    isIP(ip) === 4 ? proxy.ip : isIP(ip) === 6 && proxy.ipv6 && !ip.includes('%'),
  );
  if (!servers.length) throw new Error('Адреса DNS не подходят для этого VPN. Проверьте конфигурацию.');
  return servers;
}

function buildConfig(profile, settings, platform = process.platform) {
  if (!['darwin', 'win32'].includes(platform)) throw new Error('Поддерживаются Windows и macOS.');
  if (
    profile?.proxy?.type !== 'wireguard' ||
    profile.proxy.name !== 'TORCH' ||
    !(profile.proxy.ip || profile.proxy.ipv6) ||
    !Array.isArray(profile.dns)
  ) {
    throw new Error('Проверьте конфигурацию VPN.');
  }
  if (!['selected', 'all'].includes(settings?.mode)) throw new Error('Выберите режим VPN.');
  const selected = settings.mode === 'selected';
  if (selected && (!Array.isArray(settings.apps) || !settings.apps.length)) {
    throw new Error('Выберите хотя бы одно приложение или папку.');
  }

  const windows = platform === 'win32';
  const servers = tunnelDNS(profile);
  const rules = selected ? settings.apps.map((app) => processRule(app, windows)) : [];
  rules.push(selected ? 'MATCH,DIRECT' : 'MATCH,TORCH');

  // Fake addresses defer A/AAAA resolution until the originating socket can
  // be identified. The WireGuard outbound resolves names inside the tunnel.
  // Other system queries have no app owner. Only full mode tunnels those.
  const nameservers = selected
    ? ['system']
    : servers.map((ip) => `udp://${isIP(ip) === 6 ? '[' + ip + ']' : ip}:53#TORCH`);

  return {
    mode: 'rule',
    ipv6: true, // keep IPv6 in the TUN even with an IPv4-only VPN
    'allow-lan': false,
    'log-level': 'silent',
    'geo-auto-update': false,
    'find-process-mode': selected ? 'strict' : 'off',
    profile: { 'store-selected': false, 'store-fake-ip': false },
    tun: {
      enable: true,
      ...(windows && { device: 'TorchVPN' }),
      stack: 'mips',
      'auto-route': true,
      'auto-detect-interface': true,
      'strict-route': true,
      'disable-icmp-forwarding': true, // Mihomo would otherwise ping via DIRECT
      'dns-mode': windows ? 'hijack' : 'native',
      'dns-hijack': ['0.0.0.0:53', '[::]:53'],
    },
    dns: {
      enable: true,
      ipv6: true,
      'enhanced-mode': 'fake-ip',
      'fake-ip-range': '198.18.0.1/16',
      'fake-ip-range6': 'fdfe:dcba:9876::1/64',
      'default-nameserver': ['system'],
      'proxy-server-nameserver': ['system'], // bootstrap the VPN endpoint
      'direct-nameserver': ['system'],
      nameserver: nameservers,
      'fallback-filter': { geoip: false },
    },
    // Without UDP support Mihomo skips even a matched rule for datagrams.
    proxies: [{ ...profile.proxy, udp: true, 'remote-dns-resolve': true, dns: servers }],
    rules,
  };
}

module.exports = { buildConfig };
