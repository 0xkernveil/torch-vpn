'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
function compile(output, os, arch, gui) {
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const flags = gui && os === 'windows' ? '-w -s -H windowsgui' : '-w -s';
  execFileSync(
    'go',
    [
      'build',
      '-buildvcs=false',
      '-mod=readonly',
      '-tags',
      'with_gvisor',
      '-trimpath',
      '-ldflags',
      flags,
      '-o',
      output,
      '.',
    ],
    {
      cwd: 'native',
      stdio: 'inherit',
      env: { ...process.env, CGO_ENABLED: '0', GOOS: os, GOARCH: arch === 'x64' ? 'amd64' : arch },
    },
  );
}
if (require.main === module) {
  const win = process.platform === 'win32';
  compile(
    path.resolve('.tools', win ? 'torch-core.exe' : 'torch-core'),
    win ? 'windows' : process.platform,
    process.arch,
    false,
  );
}
module.exports = compile;
