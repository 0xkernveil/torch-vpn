'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

// Some macOS releases return a generic document for .app via getFileIcon.
// Read a PNG representation from the bundle's own icns when available.
function pngFromIcns(data) {
  if (data.toString('ascii', 0, 4) !== 'icns') return;
  let best,
    score = Infinity;
  for (let i = 8; i + 8 <= data.length; ) {
    const size = data.readUInt32BE(i + 4);
    if (size < 8 || i + size > data.length) return;
    const block = data.subarray(i + 8, i + size);
    if (block.length > 24 && block.readUInt32BE(0) === 0x89504e47) {
      const w = block.readUInt32BE(16);
      const h = block.readUInt32BE(20);
      const rank = w >= 64 ? w : 2048 - w;
      if (w === h && w > 0 && w <= 1024 && rank < score) {
        best = block;
        score = rank;
      }
    }
    i += size;
  }
  return best;
}
async function bundleIcon(file) {
  const dir = path.join(file, 'Contents', 'Resources');
  const files = (await fs.readdir(dir)).filter((f) => /\.icns$/i.test(f));
  const filename =
    files.find((f) => /^(appicon|app|electron|application|icon)\.icns$/i.test(f)) ??
    files.find((f) => f.toLowerCase() === path.basename(file, '.app').toLowerCase() + '.icns') ??
    (files.length === 1 ? files[0] : null);
  if (!filename) return;
  const full = path.join(dir, filename);
  const stat = await fs.lstat(full);
  if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return;
  const png = pngFromIcns(await fs.readFile(full));
  if (png) return 'data:image/png;base64,' + png.toString('base64');
}
module.exports = { bundleIcon, pngFromIcns };
