'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const { posix, win32 } = require('node:path');

const popular = [
  'Discord',
  'Discord Canary',
  'Discord PTB',
  'Telegram',
  'Spotify',
  'ChatGPT',
  'Notion',
  'Google Chrome',
  'Firefox',
  'Microsoft Edge',
  'Safari',
  'Steam',
  'Visual Studio Code',
];
const names = new Map(popular.map((name) => [name.toLowerCase().replaceAll(' ', ''), name]));
names.set('chrome', 'Google Chrome');
names.set('msedge', 'Microsoft Edge');
names.set('code', 'Visual Studio Code');

const discord = ['Discord', 'DiscordCanary', 'DiscordPTB'];
const localDrive = /^[a-z]:[\\/][^:]*$/i;

function bundle(path) {
  // Electron and Chromium helpers often live several nested .app bundles deep.
  return path.match(/^\/.+?\.app(?=\/|$)/i)?.[0];
}

function label(path, windows, folder) {
  if (folder && (windows || !/\.app$/i.test(path))) {
    const name = (windows ? win32 : posix).basename(path);
    if (!windows || !discord.includes(name)) return name;
  }
  const name = windows
    ? win32.basename(path).replace(/\.exe$/i, '')
    : posix.basename(path).replace(/\.app$/i, '');
  return names.get(name.toLowerCase().replaceAll(' ', '')) || name;
}

async function normalizeApp(input) {
  const windows = os.platform() === 'win32';
  const path = windows ? win32 : posix;
  const value = typeof input === 'string' ? input.trim().replace(/^"(.+)"$/, '$1') : '';
  const valid = (file) =>
    !/[\x00-\x1f]/.test(file) && (windows ? localDrive.test(file) : posix.isAbsolute(file));
  if (!valid(value)) throw new Error('Укажите полный путь к приложению или локальной папке.');

  let file, stat;
  try {
    file = await fs.realpath(value);
    if (!valid(file)) throw new Error();
    stat = await fs.stat(file);
  } catch {
    throw new Error('Путь не найден или недоступен. Проверьте права доступа.');
  }
  if (file === path.parse(file).root) throw new Error('Выберите папку внутри диска.');
  const folder = stat.isDirectory();
  if (!folder && !(stat.isFile() && (windows ? /\.exe$/i.test(file) : stat.mode & 0o111))) {
    throw new Error(
      windows ? 'Выберите файл .exe или папку.' : 'Выберите приложение, исполняемый файл или папку.',
    );
  }
  return { name: label(file, windows, folder), path: file, kind: folder ? 'folder' : 'file', running: false };
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    childProcess.execFile(
      command,
      args,
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 12000,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

// Read only executable paths, never arguments or the environment of running apps.
// PowerShell's process bitness matches the packaged x64 application.
const windowsScan = String.raw`
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$session = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
$items = @(
  foreach ($p in [System.Diagnostics.Process]::GetProcesses()) {
    try {
      if ($p.SessionId -eq $session -and $p.Id -ne $PID) {
        $file = $p.MainModule.FileName
        if ($file) { @{path=$file; running=$true} }
      }
    } catch {}
  }
  foreach ($base in 'HKCU:\Software', 'HKLM:\Software', 'HKLM:\Software\WOW6432Node') {
    Get-ChildItem -LiteralPath "$base\Microsoft\Windows\CurrentVersion\App Paths" -ErrorAction SilentlyContinue | ForEach-Object {
      try {
        $file = $_.GetValue('')
        if ($file) { @{path=$file.Trim('"'); running=$false} }
      } catch {}
    }
  }
)
ConvertTo-Json -Compress -InputObject $items
`;

async function windowsCandidates() {
  const powershell = win32.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const output = await run(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsScan]);
  const rows = JSON.parse(output.replace(/^\uFEFF/, ''));
  const { LOCALAPPDATA, APPDATA } = process.env;
  if (APPDATA) {
    for (const app of ['Telegram Desktop\\Telegram.exe', 'Spotify\\Spotify.exe']) {
      rows.push({ path: win32.join(APPDATA, app), running: false });
    }
  }
  if (LOCALAPPDATA) {
    for (const app of discord)
      rows.push({ path: win32.join(LOCALAPPDATA, app, 'Update.exe'), running: false });
  }
  return rows.filter((row) => typeof row.path === 'string' && /\.exe$/i.test(row.path));
}

async function macCandidates() {
  const roots = ['/Applications', '/System/Applications', posix.join(os.homedir(), 'Applications')];
  const rows = [];
  async function installed(dir, depth) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    await Promise.all(
      entries.map(async (entry) => {
        if (entry.name.startsWith('.')) return;
        const path = posix.join(dir, entry.name);
        if (/\.app$/i.test(entry.name)) rows.push({ path, running: false });
        else if (depth && entry.isDirectory()) await installed(path, depth - 1);
      }),
    );
  }
  await Promise.all(roots.map((root) => installed(root, 1)));
  const output = await run('/bin/ps', ['-U', String(os.userInfo().uid), '-ww', '-o', 'comm=']);
  for (const path of output.split('\n')) {
    if (!path.startsWith('/') || /^\/(System\/Library|usr\/libexec)\//.test(path)) continue;
    rows.push({ path: bundle(path) || path, running: true });
  }
  return rows;
}

function unique(rows, windows) {
  const catalog = new Map();
  for (const row of rows) {
    const key = windows ? row.path.toLowerCase() : row.path;
    if (row.running || !catalog.has(key)) catalog.set(key, row);
  }
  return [...catalog.values()];
}

async function discoverApps() {
  const windows = os.platform() === 'win32';
  if (!windows && os.platform() !== 'darwin') return [];
  let rows;
  try {
    rows = windows ? await windowsCandidates() : await macCandidates();
  } catch {
    throw new Error('Не удалось получить список процессов. Добавьте приложение по пути.');
  }

  // Verify a real executable before promoting Discord's versioned install to
  // a folder. The same rule will cover the next app-X.Y.Z after an update.
  const roots =
    windows && process.env.LOCALAPPDATA
      ? discord.map((app) => win32.join(process.env.LOCALAPPDATA, app))
      : [];
  const apps = [];
  for (const row of unique(rows, windows)) {
    try {
      const app = await normalizeApp(row.path);
      const root = roots.find((dir) => app.path.toLowerCase().startsWith(dir.toLowerCase() + '\\'));
      if (root) Object.assign(app, { name: label(root, true, true), path: root, kind: 'folder' });
      app.running = row.running;
      apps.push(app);
    } catch {
      // A process may have exited or a registry entry may be stale.
    }
  }

  const rank = (app) => {
    const index = popular.indexOf(app.name);
    return index >= 0 ? index : popular.length + (app.running ? 0 : 1);
  };
  return unique(apps, windows).sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'ru') || a.path.localeCompare(b.path),
  );
}

module.exports = { discoverApps, normalizeApp };
