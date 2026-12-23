// Generates all PNG icons (PWA + Android launcher) from code — no binary
// assets need to be committed. Run: node scripts/generate-icons.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  let o = 0;
  for (let y = 0; y < size; y++) {
    raw[o++] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x / size, y / size);
      raw[o++] = r; raw[o++] = g; raw[o++] = b; raw[o++] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
// Dark navy field, cyan Striker triangle, dashed locator ring.
function iconPixel(u, v) {
  const dx = u - 0.5, dy = v - 0.52;
  const dist = Math.hypot(dx, dy);
  const inShip = v > 0.24 && v < 0.76 && Math.abs(dx) < (v - 0.24) * 0.62;
  const inNotch = v > 0.62 && Math.abs(dx) < (0.76 - v) * 0.45;
  if (inShip && !inNotch) return [34, 211, 238, 255];
  const angle = Math.atan2(dy, dx);
  const dash = Math.sin(angle * 14) > 0;
  if (dash && Math.abs(dist - 0.42) < 0.016) return [34, 211, 238, 200];
  return [7, 11, 20, 255];
}
const targets = [
  ["public/icons/icon-192.png", 192],
  ["public/icons/icon-512.png", 512],
  ["public/icons/icon-maskable-512.png", 512],
  ["public/icons/apple-touch-icon.png", 180],
  ["src/assets/icon-192.png", 192],
  ["src/assets/icon-512.png", 512],
  ["src/assets/icon-maskable-512.png", 512],
  ["src/assets/apple-touch-icon.png", 180],
  ["android/app/res/mipmap-mdpi/ic_launcher.png", 48],
  ["android/app/res/mipmap-hdpi/ic_launcher.png", 72],
  ["android/app/res/mipmap-xhdpi/ic_launcher.png", 96],
  ["android/app/res/mipmap-xxhdpi/ic_launcher.png", 144],
  ["android/app/res/mipmap-xxxhdpi/ic_launcher.png", 192],
];
for (const [rel, size] of targets) {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, png(size, iconPixel));
  console.log("wrote", rel, size + "x" + size);
}
