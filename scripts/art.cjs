const sharp = require('sharp');
const fs = require('node:fs');
const W = 1280,
  H = 980;
const rgb = Buffer.alloc(W * H * 3);
let seed = 312;
function noise() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296 - 0.5;
}
// A warped mesh of light with a fine photographic grain.
const colors = [
  [-0.06, 0.1, 0.32, [30, 39, 132]],
  [0.17, 0.23, 0.4, [135, 217, 255]],
  [0.35, 0.05, 0.3, [255, 241, 222]],
  [0.64, 0.15, 0.37, [252, 193, 206]],
  [0.91, 0.02, 0.4, [110, 166, 223]],
  [1, 0.45, 0.37, [37, 32, 158]],
  [0.8, 0.84, 0.42, [68, 80, 224]],
  [0.46, 0.65, 0.42, [180, 206, 251]],
  [0.28, 0.85, 0.3, [255, 207, 207]],
  [0.1, 1, 0.25, [69, 84, 219]],
  [0.04, 0.59, 0.22, [255, 243, 210]],
  [-0.1, 0.65, 0.22, [237, 79, 22]],
  [0.55, 1.15, 0.42, [119, 109, 245]],
  [0.6, 0.41, 0.33, [193, 223, 246]],
];
for (let j = 0; j < H; j++)
  for (let i = 0; i < W; i++) {
    const u = i / W,
      v = j / H;
    const x = u + 0.045 * Math.sin(7 * v + 2 * u) + 0.08 * Math.sin(4 * v - 5 * u);
    const y = v + 0.1 * Math.sin(4 * u - 3 * v) + 0.02 * Math.sin(12 * u + 3 * v);
    let n = 0,
      r = 0,
      g = 0,
      b = 0;
    for (const [cx, cy, s, c] of colors) {
      const t = Math.exp((-2.3 * ((x - cx) ** 2 + (y - cy) ** 2)) / s ** 2);
      n += t;
      r += t * c[0];
      g += t * c[1];
      b += t * c[2];
    }
    const grain = (noise() + noise() + noise()) * 31;
    for (const [k, col] of [r, g, b].entries())
      rgb[3 * (j * W + i) + k] = Math.max(0, Math.min(255, Math.round(col / n + grain + noise() * 12)));
  }
async function art() {
  await sharp(rgb, { raw: { width: W, height: H, channels: 3 } })
    .webp({ quality: 90 })
    .toFile('assets/light.webp');
  const icon = await sharp('assets/icon.svg', { density: 800 }).resize(1024).png().toBuffer();
  fs.writeFileSync('assets/icon.png', icon);
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = await Promise.all(sizes.map((n) => sharp(icon).resize(n).png().toBuffer()));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((s, i) => {
    const start = 6 + i * 16;
    header[start] = header[start + 1] = s % 256;
    header.writeUInt16LE(1, start + 4);
    header.writeUInt16LE(32, start + 6);
    header.writeUInt32LE(images[i].length, start + 8);
    header.writeUInt32LE(offset, start + 12);
    offset += images[i].length;
  });
  fs.writeFileSync('assets/icon.ico', Buffer.concat([header, ...images]));
}
art();
