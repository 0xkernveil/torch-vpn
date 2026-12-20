'use strict';

const { isIP } = require('node:net');
const { inflateSync } = require('node:zlib');
const { randomInt } = require('node:crypto');

const limit = 512 * 1024;
const invalid = 'Не удалось прочитать профиль. Вставьте конфигурацию WireGuard или AmneziaWG целиком.';
const exportHint = 'В AmneziaVPN экспортируйте клиентский профиль WireGuard или AmneziaWG.';
const awgError = 'Проверьте параметры AmneziaWG или экспортируйте профиль заново.';

class ProfileError extends Error {}
function check(ok, message = invalid) {
  if (!ok) throw new ProfileError(message);
}

const v3 = [
  'header-protection-key',
  'content-padding-addition',
  'rekey-after-time',
  'rekey-timeout',
  'reject-after-time',
  'keepalive-timeout',
  'max-handshake-attempts',
  'random-trailers',
  'disable-cookies',
];
const awgKeys = [
  'jc',
  'jmin',
  'jmax',
  's1',
  's2',
  's3',
  's4',
  'h1',
  'h2',
  'h3',
  'h4',
  'i1',
  'i2',
  'i3',
  'i4',
  'i5',
  'j1',
  'j2',
  'j3',
  'itime',
  ...v3.map((k) => k.replaceAll('-', '')),
];
const sections = {
  interface: new Set(['address', 'dns', 'privatekey', 'mtu', 'listenport', ...awgKeys]),
  peer: new Set(['publickey', 'presharedkey', 'allowedips', 'endpoint', 'persistentkeepalive']),
};

function parseIni(text) {
  const values = Object.create(null);
  const seen = new Set();
  let section;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split('#', 1)[0].trim();
    if (!line || line.startsWith(';')) continue;
    const header = /^\[(interface|peer)\]$/i.exec(line);
    if (header) {
      section = header[1].toLowerCase();
      check(!seen.has(section), 'Нужен профиль с одним интерфейсом и одним сервером.');
      seen.add(section);
      continue;
    }
    const match = /^([a-z0-9]+)\s*=\s*(.*)$/i.exec(line);
    check(section && match);
    const key = match[1].toLowerCase();
    check(sections[section].has(key), 'В профиле есть неподдерживаемые параметры. ' + exportHint);
    check(!Object.hasOwn(values, key), 'В профиле дважды задан один параметр.');
    values[key] = match[2].trim();
    if (!values[key]) check(awgKeys.includes(key));
  }
  check(seen.size === 2);
  return values;
}

// Qt qCompress writes the original byte count in big-endian order before zlib.
function decodeLink(text) {
  const encoded = text.slice(6).replace(/\s/g, '');
  check(/^[A-Za-z0-9_+/-]+={0,2}$/.test(encoded));
  let bytes = Buffer.from(encoded, 'base64url');
  check(bytes.toString('base64url') === encoded.replace(/=+$/, '').replaceAll('/', '_').replaceAll('+', '-'));
  if (bytes.length > 4 && bytes[0] === 0) {
    const length = bytes.readUInt32BE();
    check(length > 0 && length <= limit);
    bytes = inflateSync(bytes.subarray(4), { maxOutputLength: limit });
    check(bytes.length === length);
  } else if (bytes[0] === 0x78) {
    bytes = inflateSync(bytes, { maxOutputLength: limit });
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim();
}

function object(value) {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value;
}

function readExport(text) {
  const root = object(JSON.parse(text));
  check(!root.userName && !root.password && !root.auth_data && !root.api_key, exportHint);
  const containers = root.containers;
  check(Array.isArray(containers) && containers.length, exportHint);
  const matches = containers.filter((c) => !root.defaultContainer || c.container === root.defaultContainer);
  check(matches.length === 1, exportHint);
  const container = object(matches[0]);
  const awg = /^amnezia-awg2?$/.test(container.container);
  check(awg || container.container === 'amnezia-wireguard', exportHint);
  const config = object(container[awg ? 'awg' : 'wireguard']);
  let last = config.last_config;
  check(last, exportHint);
  if (typeof last === 'string') {
    last = last.trim().startsWith('[') ? { config: last } : JSON.parse(last);
  }
  object(last);
  const data = last.config ? parseIni(last.config) : Object.create(null);

  // Some exports serialize the client fields separately from the native INI.
  const fallback = (key, value) => {
    if (data[key] || value == null || value === '') return;
    check(['string', 'number', 'boolean'].includes(typeof value));
    data[key] = String(value);
  };
  fallback('address', last.client_ip);
  fallback('privatekey', last.client_priv_key);
  fallback('publickey', last.server_pub_key);
  fallback('presharedkey', last.psk_key);
  fallback('allowedips', Array.isArray(last.allowed_ips) ? last.allowed_ips.join(',') : last.allowed_ips);
  fallback('persistentkeepalive', last.persistent_keep_alive);
  fallback('mtu', last.mtu);
  if (!data.endpoint) {
    const host = last.cascade_endpoint || last.hostName || root.hostName;
    const port = last.cascade_port || last.port || config.port;
    check(typeof host === 'string' && (typeof port === 'number' || typeof port === 'string'));
    data.endpoint = (isIP(host) === 6 ? '[' + host + ']' : host) + ':' + port;
  }
  for (const [k, value] of Object.entries(last)) {
    if (awgKeys.includes(k.toLowerCase())) fallback(k.toLowerCase(), value);
  }
  const dns = [root.dns1, root.dns2].filter(Boolean);
  if (!data.dns || data.dns.includes('$')) data.dns = dns.join(',');
  const version = config.protocol_version;
  if (version) check(/^(?:1(?:\.0|\.5)?|2(?:\.0)?|3(?:\.0|\.1)?)$/.test(version), awgError);
  return { data, awg, version };
}

function integer(value, max, min = 0) {
  check(
    /^\d{1,10}$/.test(value) && Number(value) >= min && Number(value) <= max,
    'В профиле неверное числовое значение.',
  );
  return Number(value);
}

function range(value, max) {
  const parts = value.split('-');
  check(parts.length <= 2, awgError);
  const a = integer(parts[0], max);
  const b = integer(parts[1] ?? parts[0], max);
  check(a <= b, awgError);
  return [a, b];
}

function key32(value) {
  const error = 'Проверьте ключи профиля. Нужен полный клиентский конфиг.';
  check(/^[A-Za-z0-9+/]{43}=?$/.test(value), error);
  const bytes = Buffer.from(value, 'base64');
  check(bytes.some(Boolean) && bytes.toString('base64').slice(0, -1) === value.slice(0, 43), error);
  return bytes.toString('base64');
}

function awgOptions(data, version) {
  const options = {};
  const headers = [];
  for (const name of awgKeys) {
    const value = data[name];
    if (!value) continue;
    if (/^h[1-4]$/.test(name)) {
      headers.push(range(value, 0xffffffff));
      options[name] = value;
    } else if (/^[ij]\d$/.test(name)) {
      // These strings cross a line-based UAPI boundary in the core.
      check(
        value.length <= 4096 &&
          /^(?:<(?:b 0[xX][a-fA-F0-9]+|r[cd]? \d{1,4}|wt \d{1,4}|[ct]|d[sz]?)> *)+$/.test(value),
        awgError,
      );
      options[name] = value;
    } else {
      const field = v3.find((k) => k.replaceAll('-', '') === name);
      if (!field) {
        options[name] = integer(value, name === 'jc' ? 128 : name === 'itime' ? 86400 : 4096);
      } else {
        if (field === 'random-trailers' || field === 'disable-cookies') {
          check(/^(on|off|true|false|1|0)$/i.test(value), awgError);
          // Amnezia exports may include disabled flags even in v2 profiles.
          if (!/^(on|true|1)$/i.test(value)) continue;
          options[field] = true;
        } else if (field === 'header-protection-key') {
          options[field] = key32(value);
        } else {
          range(value, field === 'content-padding-addition' ? 4096 : 65535);
          options[field] = value;
        }
        options.version = 3;
      }
    }
  }
  if (options['header-protection-key']) {
    check(
      ['s1', 's2', 's3', 's4'].every((k) => options[k] >= 12),
      'Для защиты заголовков AmneziaWG нужны S1, S2, S3 и S4 от 12 байт.',
    );
  }
  if (String(version).startsWith('3')) check(options.version === 3, awgError);
  if (options.version === 3) check(!options.j1 && !options.j2 && !options.j3 && !options.itime, awgError);
  if (options.jmin != null && options.jmax != null) check(options.jmin <= options.jmax, awgError);
  if (headers.length) {
    headers.sort((a, b) => a[0] - b[0]);
    check(headers.length === 4 && headers.every(([lo], i) => !i || lo > headers[i - 1][1]), awgError);
  }
  return Object.keys(options).length ? options : undefined;
}

function splitList(value) {
  return value.split(',').map((s) => s.trim());
}

function parseProfile(input) {
  try {
    check(typeof input === 'string' && Buffer.byteLength(input) <= limit);
    let text = input.trim();
    if (/^vpn:\/\//i.test(text)) text = decodeLink(text);
    const { data, awg, version } = text.startsWith('{') ? readExport(text) : { data: parseIni(text) };
    const endpoint = /^(?:\[([a-f0-9:.]+)\]|([a-z0-9.-]+)):(\d{1,5})$/i.exec(data.endpoint);
    const badEndpoint = 'Проверьте адрес и порт сервера в Endpoint.';
    check(endpoint, badEndpoint);
    const host = endpoint[1] || endpoint[2];
    check(
      endpoint[1]
        ? isIP(host) === 6
        : isIP(host) === 4 ||
            (host.length <= 253 &&
              !/^[0-9.]+$/.test(host) &&
              host.split('.').every((p) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(p))),
      badEndpoint,
    );
    const port = integer(endpoint[3], 65535, 1);
    const proxy = {
      name: 'TORCH',
      type: 'wireguard',
      server: host,
      port,
      udp: true,
      'private-key': key32(data.privatekey),
      'public-key': key32(data.publickey),
    };
    if (data.presharedkey) proxy['pre-shared-key'] = key32(data.presharedkey);
    if (data.mtu) proxy.mtu = integer(data.mtu, 9000, 576);
    if (data.listenport) integer(data.listenport, 65535);
    check(data.address && data.allowedips, 'В профиле нужны Address и AllowedIPs.');
    for (const address of splitList(data.address)) {
      const [ip, mask, ...extra] = address.split('/');
      const family = isIP(ip);
      const key = family === 4 ? 'ip' : 'ipv6';
      check(
        family && !ip.includes('%') && !extra.length && !proxy[key],
        'Проверьте адреса интерфейса в Address.',
      );
      if (mask != null) integer(mask, family === 4 ? 32 : 128);
      proxy[key] = address;
    }
    // Mihomo's single-peer shortcut always routes the whole address family.
    // Reject narrow routes instead of widening the user's AllowedIPs silently.
    const allowed = splitList(data.allowedips);
    check(
      allowed.every((v) => v === '0.0.0.0/0' || v === '::/0') &&
        (!proxy.ip || allowed.includes('0.0.0.0/0')) &&
        (!proxy.ipv6 || allowed.includes('::/0')),
      'Нужен профиль с полным доступом в интернет. Выбор приложений настраивается в Torch.',
    );
    const dns = data.dns ? splitList(data.dns) : [];
    check(
      dns.length <= 8 && dns.every((v) => isIP(v) && !v.includes('%')),
      'В DNS нужны IP-адреса серверов.',
    );
    if (dns.length) {
      proxy.dns = dns;
      proxy['remote-dns-resolve'] = true;
    }
    const options = awgOptions(data, version);
    if (awg !== undefined) check(awg === Boolean(options), awgError);
    if (options) proxy['amnezia-wg-option'] = options;
    if (data.persistentkeepalive) {
      const [lo, hi] = range(data.persistentkeepalive, 65535);
      // The core accepts one integer. Sample once per profile parse for AWG 3.
      check(lo === hi || options?.version === 3, awgError);
      proxy['persistent-keepalive'] = lo === hi ? lo : randomInt(lo, hi + 1);
    }
    return { protocol: options ? 'AmneziaWG' : 'WireGuard', host, port, dns, proxy };
  } catch (error) {
    if (error instanceof ProfileError) throw error;
    // JSON and zlib exception messages may contain private material.
    throw new ProfileError(invalid);
  }
}

module.exports = { parseProfile };
