'use strict';
// Exercise the real sandboxed renderer, bridge, IPC and profile parser. Replace
// the keychain, inventory and privileged launch so CI cannot change routes.
const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'torch-test-'));
app.setPath('userData', tmp);
app.dock?.hide();
app.commandLine.appendSwitch('disable-background-timer-throttling');
safeStorage.isEncryptionAvailable = () => true;
safeStorage.encryptString = (s) => Buffer.from(s);
safeStorage.decryptString = (b) => b.toString();
const rows = [
  'Telegram',
  'Spotify',
  'Google Chrome',
  'Safari',
  'Visual Studio Code',
  'Discord',
  'Firefox',
  'Steam',
].map((name, i) => ({
  name,
  path: process.platform === 'win32' ? path.join(tmp, name) : '/Applications/' + name + '.app',
  running: i === 0 || i === 3,
  kind: 'folder',
}));
require('../lib/apps.cjs').discoverApps = async () => rows;
let calls = 0;
require('../lib/tunnel.cjs').startTunnel = (_, __, config, notify) => {
  calls++;
  assert.equal(config.rules.at(-1), calls === 1 ? 'MATCH,DIRECT' : 'MATCH,TORCH');
  setTimeout(() => notify('online'), 60);
  return { stop: async () => notify('off') };
};
const origExists = fs.existsSync;
fs.existsSync = (p) =>
  rows.some((a) => a.path === p) || /torch-core(\.exe)?$/.test(String(p)) || origExists(p);
const key = (n) => Buffer.alloc(32, n).toString('base64');
const ini = `[Interface]
Address = 10.1.0.2/32
PrivateKey = ${key(1)}
Jc = 3
Jmin = 15
Jmax = 25
S1 = 30
S2 = 44
H1 = 12345678
H2 = 12345679
H3 = 12345680
H4 = 3976543210
[Peer]
PublicKey = ${key(2)}
AllowedIPs = 0.0.0.0/0
Endpoint = vpn.example.org:51280`;
app.once('browser-window-created', (_, win) => {
  win.setOpacity(0);
  win.show = () => win.showInactive();
  const wc = win.webContents;
  wc.setBackgroundThrottling(false);
  wc.on('console-message', (_, details) => {
    if (details.level === 'error') console.error(details.message);
  });
  wc.once('did-finish-load', async () => {
    const js = (code) => wc.executeJavaScript(code);
    const click = async (name) => {
      await js(`document.querySelector('[data-action="${name}"]').click()`);
      await wait(80);
    };
    const shot = async (name) => {
      await wait(180);
      if (process.env.TORCH_SHOTS) {
        const image = await wc.capturePage();
        fs.writeFileSync(
          path.join(process.env.TORCH_SHOTS, name + '.png'),
          image.resize({ width: 460 }).toPNG(),
        );
      }
    };
    try {
      await shot('welcome');
      await click('manual');
      await js(`document.querySelector('#config').value=${JSON.stringify(ini)}`);
      await click('parse');
      assert.equal(await js("document.querySelectorAll('.list .row').length"), rows.length);
      await js("document.querySelector('.list .row').click()");
      assert.equal(await js("document.querySelector('.list .row').getAttribute('aria-pressed')"), 'true');
      await shot('selected');
      await click('running');
      assert.equal(await js("document.querySelectorAll('.list .row').length"), 2);
      await click('add');
      await click('path');
      await js(`document.querySelector('#path').value=${JSON.stringify(tmp)}`);
      await click('manualPath');
      assert.equal(await js("document.querySelectorAll('.list .row').length"), 2);
      await js("document.querySelectorAll('.list .row')[0].click()");
      await click('save');
      await wait(130);
      assert.equal(await js("document.querySelector('h1').textContent"), 'VPN подключён');
      await shot('online');
      await click('toggle');
      await shot('off');
      await click('routes');
      await click('all');
      await shot('all');
      await click('save');
      await click('toggle');
      await wait(130);
      assert.equal(calls, 2);
      await click('toggle');
      await click('profile');
      await click('forget');
      await click('remove');
      assert.equal(await js("document.querySelector('h1').textContent"), 'Добавьте VPN');
      console.log('UI smoke passed (simulated network and storage)');
      app.exit(0);
    } catch (e) {
      console.error(e, await js('document.body.innerText'));
      app.exit(1);
    }
  });
});
app.on('quit', () => fs.rmSync(tmp, { recursive: true, force: true }));
require('../main.cjs');
