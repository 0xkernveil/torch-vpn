'use strict';
const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  safeStorage,
  clipboard,
  Tray,
  nativeImage,
  shell,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { parseProfile } = require('./lib/profile.cjs');
const { buildConfig } = require('./lib/routing.cjs');
const { discoverApps, normalizeApp } = require('./lib/apps.cjs');
const { bundleIcon } = require('./lib/icons.cjs');
const { startTunnel } = require('./lib/tunnel.cjs');

const windows = process.platform === 'win32';
const page = path.join(__dirname, 'renderer/index.html');
const dir = app.getPath('userData');
const file = path.join(dir, 'profile.bin');
const core = path.join(
  app.isPackaged ? process.resourcesPath : path.join(__dirname, '.tools'),
  windows ? 'torch-core.exe' : 'torch-core',
);
const blank = () => ({ text: '', mode: 'selected', apps: [], configured: false });
let prefs = blank(),
  profile,
  window,
  session,
  phase = 'off',
  since = 0,
  message = '';
let tray,
  quitting = false;
const history = [];
const catalog = new Map();
const key = (p) => (windows ? p.toLowerCase() : p);
function remember(item) {
  catalog.set(key(item.path), item);
  return item;
}

function restore() {
  if (!fs.existsSync(file)) return;
  try {
    const saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
    const parsed = parseProfile(saved.text);
    if (saved.configured) buildConfig(parsed, saved);
    saved.apps.forEach(remember);
    prefs = saved;
    profile = parsed;
  } catch {
    message = 'Не удалось открыть сохранённый профиль. Перезапустите Torch или добавьте профиль заново.';
  }
}

function save(next) {
  try {
    if (!safeStorage.isEncryptionAvailable()) throw Error();
    const encrypted = safeStorage.encryptString(JSON.stringify(next));
    fs.writeFileSync(file + '.tmp', encrypted, { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
    prefs = next;
  } catch {
    throw Error('Не удалось сохранить профиль в защищённом хранилище системы.');
  }
}
function snapshot() {
  return {
    platform: process.platform,
    version: app.getVersion(),
    phase,
    since,
    traffic: history,
    message,
    profile: profile && { host: profile.host, port: profile.port, protocol: profile.protocol },
    mode: prefs.mode,
    apps: prefs.apps,
    configured: prefs.configured,
  };
}
function sendTraffic() {
  if (window && !window.isDestroyed() && window.isVisible()) window.webContents.send('traffic', history);
}
function notify(status, detail = '') {
  if (status === 'traffic') {
    if (phase !== 'online') return;
    history.push(detail);
    if (history.length > 60) history.shift();
    sendTraffic();
    return;
  }
  if (status !== 'online') history.length = 0;
  if (status === 'off') session = null;
  if (status === 'online' && phase !== 'online') since = Date.now();
  phase = status;
  message = detail;
  updateTray();
  if (window && !window.isDestroyed()) window.webContents.send('status', snapshot());
}

function editable() {
  if (session) throw Error('Сначала отключите VPN.');
}

async function pick(type) {
  const result = await dialog.showOpenDialog(window, {
    properties: [type === 'folder' ? 'openDirectory' : 'openFile'],
    filters:
      type === 'profile'
        ? [
            { name: 'AmneziaWG / WireGuard', extensions: ['conf', 'vpn', 'txt', 'wg', 'awg'] },
            { name: 'Все файлы', extensions: ['*'] },
          ]
        : windows && type === 'file'
          ? [{ name: 'Программа', extensions: ['exe'] }]
          : undefined,
  });
  return result.filePaths[0];
}

async function importProfile(source, input) {
  editable();
  if (source === 'file') {
    const selected = await pick('profile');
    if (!selected) return;
    if (fs.statSync(selected).size > 524288) throw Error('Файл профиля слишком большой.');
    input = fs.readFileSync(selected, 'utf8');
  } else if (source === 'clipboard') input = clipboard.readText();
  if (!input) throw Error('Скопируйте ключ vpn:// или весь текст конфигурации.');
  const parsed = parseProfile(input);
  buildConfig(parsed, { mode: 'all' });
  editable();
  save({ ...prefs, text: input, configured: false });
  profile = parsed;
  message = '';
  return snapshot();
}

async function configure(mode, paths) {
  editable();
  if (!profile || !Array.isArray(paths) || paths.length > 512) throw Error('Проверьте список приложений.');
  const apps = [];
  for (const p of new Set(paths)) {
    const item = catalog.get(key(p));
    if (!item) throw Error('Обновите список приложений.');
    apps.push({ path: item.path, name: item.name, kind: item.kind });
  }
  const next = { ...prefs, mode, apps, configured: true };
  buildConfig(profile, next);
  save(next);
  message = '';
  return snapshot();
}

async function toggle() {
  if (session) {
    await session.stop();
    return snapshot();
  }
  if (!prefs.configured || !profile) throw Error('Завершите настройку профиля.');
  if (prefs.mode === 'selected') {
    for (const item of prefs.apps) {
      if (!fs.existsSync(item.path))
        throw Error('Путь больше не существует. Обновите список приложений в настройках.');
    }
  }
  const config = buildConfig(profile, prefs);
  if (!fs.existsSync(core)) throw Error('Сетевой модуль не найден. Переустановите Torch VPN.');
  session = startTunnel(core, dir, config, notify);
  notify('authorizing');
  return snapshot();
}

async function icon(p) {
  const item = catalog.get(key(p));
  if (!item) return;
  let file = item.path;
  if (windows && item.kind === 'folder' && /^Discord( PTB| Canary)?$/.test(item.name)) {
    const versions = (await fs.promises.readdir(file))
      .filter((x) => /^app-[\d.]+$/.test(x))
      .sort()
      .reverse();
    if (versions.length) file = path.join(file, versions[0], item.name.replaceAll(' ', '') + '.exe');
  }
  if (!windows && /\.app$/i.test(file)) {
    const png = await bundleIcon(file).catch(() => null);
    if (png) return png;
  }
  const image = await app.getFileIcon(file, { size: 'normal' });
  return image.resize({ width: 40, height: 40 }).toDataURL();
}

const actions = {
  state: snapshot,
  importProfile,
  configure,
  toggle,
  icon,
  apps: async () => (await discoverApps()).filter((item) => item.path !== process.execPath).map(remember),
  add: async (type, p) => {
    editable();
    if (type !== 'path') p = await pick(type === 'folder' ? 'folder' : 'file');
    if (p) return remember(await normalizeApp(p));
  },
  remove: () => {
    editable();
    fs.rmSync(file, { force: true });
    prefs = blank();
    profile = null;
    message = '';
    catalog.clear();
    return snapshot();
  },
};
function showWindow() {
  if (quitting || !window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  sendTraffic();
}
function updateTray() {
  if (!tray || tray.isDestroyed() || quitting) return;
  const status =
    phase === 'online'
      ? prefs.mode === 'all'
        ? 'Всё через VPN'
        : 'VPN для выбранных приложений'
      : phase === 'off'
        ? 'VPN выключен'
        : phase === 'stopping'
          ? 'Отключение…'
          : 'Подключение…';
  tray.setToolTip('Torch VPN · ' + status);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Torch VPN ' + app.getVersion(), enabled: false },
      { label: status, enabled: false },
      { type: 'separator' },
      { label: 'Открыть Torch VPN', click: showWindow },
      {
        label: 'Скачать обновление…',
        click: () => shell.openExternal('https://github.com/0xkernveil/torch-vpn/releases'),
      },
      { type: 'separator' },
      { label: 'Выйти из Torch VPN', click: () => app.quit() },
    ]),
  );
}
function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets/icon.png'));
  if (icon.isEmpty()) return;
  tray = new Tray(icon.resize({ width: windows ? 32 : 18 }));
  if (windows) tray.on('click', showWindow);
  updateTray();
}
function createWindow() {
  window = new BrowserWindow({
    width: 460,
    height: 750,
    minWidth: 400,
    minHeight: 625,
    useContentSize: true,
    title: 'Torch VPN',
    backgroundColor: '#0a0a0b',
    show: false,
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 18, y: 19 },
    ...(windows && { titleBarOverlay: { color: '#0a0a0b', symbolColor: '#ffffff', height: 43 } }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_, __, cb) => cb(false));
  window.on('close', (event) => {
    if (quitting || !tray || tray.isDestroyed()) return;
    event.preventDefault();
    window.hide();
  });
  window.once('ready-to-show', () => window.show());
  window.loadFile(page);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('before-quit', (event) => {
    if (session) {
      event.preventDefault();
      if (quitting) return;
      quitting = true;
      session.stop().then(() => app.quit());
      return;
    }
    quitting = true;
    tray?.destroy();
  });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    Menu.setApplicationMenu(
      windows
        ? null
        : Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]),
    );
    restore();
    for (const [name, action] of Object.entries(actions)) {
      ipcMain.handle(name, async (event, ...args) => {
        if (
          event.senderFrame !== window.webContents.mainFrame ||
          event.senderFrame.url !== pathToFileURL(page).href
        )
          return { error: 'Доступ закрыт.' };
        try {
          return { value: await action(...args) };
        } catch (e) {
          return {
            error: /^[А-ЯЁ]/.test(e.message)
              ? e.message
              : 'Не удалось выполнить действие. Проверьте права доступа.',
          };
        }
      });
    }
    createTray();
    createWindow();
  });
}
