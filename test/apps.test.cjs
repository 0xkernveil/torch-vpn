'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const childProcess = require('node:child_process');
const { discoverApps, normalizeApp } = require('../lib/apps.cjs');

function files(t, platform, entries) {
  t.mock.method(os, 'platform', () => platform);
  t.mock.method(fs, 'realpath', async (path) => {
    if (!entries.has(path)) throw new Error('inaccessible: ' + path);
    return path;
  });
  t.mock.method(fs, 'stat', async (path) => ({
    isFile: () => entries.get(path) !== 'dir',
    isDirectory: () => entries.get(path) === 'dir',
    mode: entries.get(path) === 'exec' ? 0o755 : 0o644,
  }));
}

test('macOS groups nested helpers and combines installed and running apps', async (t) => {
  files(
    t,
    'darwin',
    new Map([
      ['/Applications/Discord.app', 'dir'],
      ['/Applications/Editor.app', 'dir'],
      ['/Applications/Utilities/My Tool.app', 'dir'],
      ['/opt/bin/music', 'exec'],
    ]),
  );
  t.mock.method(fs, 'readdir', async (dir) => {
    const names =
      {
        '/Applications': ['Editor.app', 'Discord.app', 'Utilities'],
        '/Applications/Utilities': ['My Tool.app'],
      }[dir] || [];
    return names.map((name) => ({ name, isDirectory: () => true }));
  });
  t.mock.method(childProcess, 'execFile', (cmd, args, opts, cb) => {
    assert.equal(cmd, '/bin/ps');
    assert.equal(args.at(-1), 'comm=');
    cb(
      null,
      [
        '/Applications/Discord.app/Contents/Frameworks/Discord Helper.app/Contents/MacOS/Discord Helper',
        '/Applications/Discord.app/Contents/MacOS/Discord',
        '/opt/bin/music',
        '/opt/bin/gone',
      ].join('\n'),
    );
  });
  assert.deepEqual(await discoverApps(), [
    { name: 'Discord', kind: 'folder', path: '/Applications/Discord.app', running: true },
    { name: 'music', kind: 'file', path: '/opt/bin/music', running: true },
    { name: 'Editor', kind: 'folder', path: '/Applications/Editor.app', running: false },
    { name: 'My Tool', kind: 'folder', path: '/Applications/Utilities/My Tool.app', running: false },
  ]);
});

test('Windows keeps Discord across updates and deduplicates paths case-insensitively', async (t) => {
  const local = 'C:\\Users\\Test\\AppData\\Local';
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = local;
  t.after(() => {
    if (previous == null) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previous;
  });
  const root = local + '\\Discord';
  const oldVersion = root + '\\app-1.0.0\\Discord.exe';
  const update = root + '\\Update.exe';
  const nextVersion = root + '\\app-1.1.0\\Discord.exe';
  const similar = root + 'Tools\\sample.exe';
  const chrome = 'C:\\Приложения\\chrome.exe';
  files(
    t,
    'win32',
    new Map([oldVersion, update, nextVersion, similar, chrome].map((file) => [file, 'exec'])),
  );
  t.mock.method(childProcess, 'execFile', (cmd, args, opts, cb) => {
    assert.ok(cmd.endsWith('\\powershell.exe'));
    assert.equal(opts.windowsHide, true);
    assert.ok(args.includes('-NoProfile'));
    cb(
      null,
      '\uFEFF' +
        JSON.stringify([
          { path: chrome.toUpperCase(), running: false },
          { path: chrome, running: true },
          { path: oldVersion, running: false },
          { path: nextVersion, running: true },
          { path: similar, running: true },
          { path: 'C:\\gone.exe', running: false },
        ]),
    );
  });
  assert.deepEqual(await discoverApps(), [
    { name: 'Discord', path: root, running: true, kind: 'folder' },
    { name: 'Google Chrome', path: chrome, running: true, kind: 'file' },
    { name: 'sample', path: similar, running: true, kind: 'file' },
  ]);
  assert.equal((await normalizeApp(nextVersion)).kind, 'file');
});

test('Windows manual paths accept quoted folders but reject roots, devices, UNC and streams', async (t) => {
  const folder = 'C:\\My Apps';
  files(
    t,
    'win32',
    new Map([
      [folder, 'dir'],
      ['C:\\', 'dir'],
      ['C:\\a.doc', 'file'],
    ]),
  );
  assert.deepEqual(await normalizeApp(' "' + folder + '" '), {
    name: 'My Apps',
    path: folder,
    kind: 'folder',
    running: false,
  });
  for (const value of [
    'C:\\',
    'C:\\a.doc',
    'C:app.exe',
    '\\\\server\\a.exe',
    '\\\\?\\C:\\a.exe',
    'C:\\a.exe:x.exe',
    'C:\\a.exe\nx',
  ]) {
    await assert.rejects(normalizeApp(value), /Укажите|Выберите/);
  }
});

test('macOS validates manual selections and does not echo unavailable paths', async (t) => {
  files(
    t,
    'darwin',
    new Map([
      ['/', 'dir'],
      ['/tmp/script', 'exec'],
      ['/tmp/doc', 'file'],
    ]),
  );
  assert.equal((await normalizeApp('/tmp/script')).kind, 'file');
  for (const value of ['/', '/tmp/doc', '../bad', null]) {
    await assert.rejects(normalizeApp(value), /Укажите|Выберите/);
  }
  await assert.rejects(normalizeApp('/private/secret'), (error) => !error.message.includes('secret'));
});

test('failed process enumeration produces an actionable error without raw diagnostics', async (t) => {
  t.mock.method(os, 'platform', () => 'win32');
  t.mock.method(childProcess, 'execFile', (cmd, args, opts, cb) => cb(new Error('raw diagnostics')));
  await assert.rejects(
    discoverApps(),
    /^Error: Не удалось получить список процессов\. Добавьте приложение по пути\.$/,
  );
});
