'use strict';
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { randomBytes, createHash } = require('node:crypto');
const { spawn } = require('node:child_process');

const digest = (value) => createHash('sha256').update(value).digest('hex');
const failures = {
  tun: 'Не удалось создать сетевой интерфейс. Отключите другие VPN и повторите попытку.',
  offline: 'Нет ответа через VPN. Проверьте подключение к интернету и профиль сервера.',
  config: 'Сетевой модуль отклонил профиль. Проверьте параметры сервера.',
  denied: 'Не удалось запустить VPN. Подтвердите запрос администратора или проверьте установку.',
  lost: 'Связь с сетевым модулем прервалась. Подключитесь заново.',
};

function elevate(binary, args) {
  const options = { windowsHide: true, stdio: 'ignore' };
  if (process.platform === 'darwin') {
    // All dynamic values are AppleScript arguments, never script source.
    const script = `on run argv
      set cmd to "exec"
      repeat with arg in argv
        set cmd to cmd & " " & quoted form of (contents of arg)
      end repeat
      do shell script cmd with administrator privileges with prompt "Torch VPN запрашивает доступ к сетевому интерфейсу."
    end run`;
    return spawn('/usr/bin/osascript', ['-e', script, binary, ...args], options);
  }
  const ps = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const argLine = args.map((value) => '"' + value + '"').join(' ');
  const command = `$ErrorActionPreference='Stop'; $p=Start-Process -Verb RunAs -FilePath ${quote(binary)} -ArgumentList ${quote(argLine)} -PassThru -Wait; exit $p.ExitCode`;
  return spawn(
    ps,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')],
    options,
  );
}

// Only the elevated helper which proves possession of a one-use credential
// receives the configuration. Losing the parent socket shuts the tunnel down.
function startTunnel(binary, directory, config, notify, launch = elevate) {
  const token = randomBytes(32).toString('hex');
  const file = path.join(directory, 'session-' + randomBytes(12).toString('hex'));
  const payload = JSON.stringify(config) + '\n';
  let active, finished, stopping, reason, timeout, resolve;
  const done = new Promise((r) => {
    resolve = r;
  });
  const clean = () => {
    try {
      fs.unlinkSync(file);
    } catch {}
  };
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    let buffer = '';
    socket.setEncoding('utf8');
    socket.setTimeout(3000, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.on('end', () => socket.destroy());
    socket.on('close', () => {
      if (active === socket) finish(reason || 'lost');
    });
    socket.on('data', (chunk) => {
      if (finished) return socket.destroy();
      // A late sample can race with stop(). Wait for EOF after tunnel cleanup.
      if (stopping) return;
      buffer += chunk;
      while (buffer.includes('\n')) {
        const i = buffer.indexOf('\n');
        if (i > 512) return socket.destroy();
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 1);
        if (!active) {
          if (line !== token) return socket.destroy();
          active = socket;
          clean();
          server.close();
          socket.setTimeout(0);
          socket.write(payload);
          notify('starting');
          arm(35000, 'lost');
        } else if (active !== socket) return socket.destroy();
        else if (line === 'checking' || line === 'online') {
          arm(line === 'online' ? 100000 : 25000, 'lost');
          notify(line);
        } else if (Object.hasOwn(failures, line)) reason = line;
        else {
          const sample = /^traffic (\d{1,15}) (\d{1,15})$/.exec(line);
          if (sample) notify('traffic', { down: Number(sample[1]), up: Number(sample[2]) });
        }
      }
      if (buffer.length > 512) socket.destroy();
    });
  });
  function arm(ms, failure) {
    clearTimeout(timeout);
    timeout = setTimeout(() => finish(failure), ms);
  }
  function finish(code) {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    clean();
    if (server.listening) server.close();
    active?.destroy();
    notify('off', stopping ? '' : failures[code]);
    resolve();
  }
  server.on('error', () => finish('denied'));
  fs.writeFileSync(file, token, { mode: 0o600, flag: 'wx' });
  arm(120000, 'denied');
  server.listen(0, '127.0.0.1', () => {
    if (finished) return server.close();
    try {
      const proc = launch(binary, [String(server.address().port), file, digest(token), digest(payload)]);
      proc.once('error', () => finish('denied'));
      proc.once('exit', () => {
        if (!active) finish('denied');
      });
    } catch {
      finish('denied');
    }
  });
  return {
    done,
    stop() {
      if (finished || stopping) return done;
      stopping = true;
      if (!active) finish();
      else {
        notify('stopping');
        active.end();
        arm(8000, 'lost');
      }
      return done;
    },
  };
}
module.exports = { startTunnel };
