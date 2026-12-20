'use strict';
const fs = require('node:fs');
const path = require('node:path');
const compile = require('./core.cjs');
const { build, Platform, Arch } = require('electron-builder');
const { version, devDependencies } = require('../package.json');

const target = process.argv[2] || (process.platform === 'win32' ? 'win' : 'mac');
const arch = process.argv[3] || (target === 'win' ? 'x64' : process.arch);
const win = target === 'win';
if (!['mac', 'win'].includes(target) || !['x64', 'arm64'].includes(arch) || (win && arch !== 'x64')) {
  throw Error('Usage: npm run build -- win x64 | mac arm64 | mac x64');
}
const name = 'torch-core' + (win ? '.exe' : '');
const out = path.resolve('.tools', target + '-' + arch, name);
compile(out, win ? 'windows' : 'darwin', arch, true);
const platform = win ? Platform.WINDOWS : Platform.MAC;
const zip = 'electron-v' + devDependencies.electron + '-' + (win ? 'win32' : 'darwin') + '-' + arch + '.zip';
const electronDist = process.env.TORCH_ELECTRON_DIST;
if (electronDist) {
  const sha = require('node:crypto')
    .createHash('sha256')
    .update(fs.readFileSync(path.join(electronDist, zip)))
    .digest('hex');
  if (sha !== require('../node_modules/electron/checksums.json')[zip])
    throw Error('Electron checksum mismatch');
}
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
build({
  targets: platform.createTarget(win ? 'nsis' : 'dmg', Arch[arch]),
  publish: 'never',
  config: {
    appId: 'io.github.0xkernveil.torchvpn',
    productName: 'Torch VPN',
    artifactName: 'Torch-VPN-' + version + '-' + (win ? 'Windows' : 'macOS') + '-' + arch + '.${ext}',
    directories: { output: 'dist/' + target + '-' + arch },
    ...(electronDist && { electronDist }),
    asar: true,
    npmRebuild: false,
    electronLanguages: ['ru', 'en'],
    files: [
      'main.cjs',
      'preload.cjs',
      'renderer/**',
      'lib/*.cjs',
      'assets/light.webp',
      'assets/icon.png',
      'LICENSE',
      'NOTICE.md',
      'package.json',
    ],
    electronFuses: {
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      onlyLoadAppFromAsar: true,
      enableEmbeddedAsarIntegrityValidation: true,
    },
    extraResources: [{ from: out, to: name }, 'NOTICE.md', 'LICENSE', ...(win ? ['WINTUN-LICENSE.txt'] : [])],
    mac: {
      icon: 'assets/icon.png',
      identity: '-',
      hardenedRuntime: false,
      category: 'public.app-category.utilities',
    },
    dmg: { title: 'Torch VPN', sign: false },
    win: { icon: 'assets/icon.ico', signExecutable: false },
    nsis: {
      include: 'scripts/update.nsh',
      oneClick: true,
      perMachine: false,
      deleteAppDataOnUninstall: false,
      createDesktopShortcut: true,
      runAfterFinish: true,
    },
  },
}).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
