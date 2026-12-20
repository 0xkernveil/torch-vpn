'use strict';
// Exercise the real sandboxed renderer, bridge, IPC and profile parser. Replace
// the keychain, inventory and privileged launch so CI cannot change routes.
const { app, safeStorage, Tray } = require('electron');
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
let calls = 0,
  stops = 0,
  trayMenu,
  report;
const setContextMenu = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (menu) {
  trayMenu = menu;
  return setContextMenu.call(this, menu);
};
function trayClick(label) {
  const item = trayMenu.items.find((i) => i.label === label);
  assert.ok(item);
  item.click();
}
require('../lib/tunnel.cjs').startTunnel = (_, __, config, notify) => {
  calls++;
  report = notify;
  assert.equal(config.rules.at(-1), calls === 1 ? 'MATCH,DIRECT' : 'MATCH,TORCH');
  setTimeout(() => notify('online'), 60);
  return {
    stop: async () => {
      stops++;
      notify('stopping');
      await wait(30);
      notify('off');
    },
  };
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
      assert.ok(trayMenu.items.some((i) => i.label === 'VPN для выбранных приложений'));
      win.close();
      await wait(100);
      assert.equal(win.isDestroyed(), false);
      assert.equal(win.isVisible(), false);
      assert.equal(stops, 0);
      for (let i = 0; i < 60; i++) {
        report('traffic', {
          down: Math.round(
            1000 *
              (20 +
                12 * Math.sin(i) +
                400 * Math.exp(-((i - 24) ** 2) / 3) +
                1900 * Math.exp(-((i - 47) ** 2) / 10) +
                800 * Math.exp(-((i - 56) ** 2) / 7)),
          ),
          up: 3200,
        });
      }
      report('traffic', { down: 1247805, up: 3809 });
      trayClick('Открыть Torch VPN');
      await wait(150);
      assert.ok(win.isVisible());
      assert.equal(await js("document.querySelector('#download').textContent"), '1.19 MiB/s');
      assert.equal(await js("document.querySelector('#upload').textContent"), '3.72 KiB/s');
      assert.equal(await js("document.querySelector('#curve').getAttribute('d').split('L').length"), 60);
      await shot('online');
      win.setContentSize(400, 625);
      await shot('compact');
      assert.ok(await js("document.querySelector('#traffic').getBoundingClientRect().bottom<=innerHeight"));
      win.setContentSize(460, 750);
      win.close();
      app.emit('second-instance');
      await wait(100);
      assert.ok(win.isVisible());
      assert.equal(stops, 0);
      await click('toggle');
      assert.equal(await js("document.querySelector('#traffic')"), null);
      assert.equal(stops, 1);
      await shot('off');
      await click('routes');
      await click('all');
      await shot('all');
      await click('save');
      await click('toggle');
      await wait(130);
      assert.equal(calls, 2);
      assert.equal(await js("document.querySelector('#download').textContent"), '—');
      assert.ok(trayMenu.items.some((i) => i.label === 'Всё через VPN'));
      await click('toggle');
      await click('profile');
      await click('forget');
      await click('remove');
      assert.equal(await js("document.querySelector('h1').textContent"), 'Добавьте VPN');
      await click('manual');
      await js(`document.querySelector('#config').value=${JSON.stringify(ini)}`);
      await click('parse');
      await click('all');
      await click('save');
      await wait(130);
      win.close();
      assert.equal(stops, 2);
      app.once('will-quit', () => {
        if (stops !== 3) process.exitCode = 1;
        else
          console.log(
            'UI smoke passed including close, restore, traffic history and tray quit (simulated network and storage)',
          );
      });
      trayClick('Выйти из Torch VPN');
    } catch (e) {
      console.error(e, await js('document.body.innerText'));
      app.exit(1);
    }
  });
});
app.on('quit', () => fs.rmSync(tmp, { recursive: true, force: true }));
require('../main.cjs');
