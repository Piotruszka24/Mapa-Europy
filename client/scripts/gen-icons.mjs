import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../public');

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function inTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function createIconPixelRenderer(scale) {
  const s = (val) => 0.5 + (val - 0.5) * scale;

  const backApex = [s(0.62), s(0.39)];
  const backLeft = [s(0.45), s(0.67)];
  const backRight = [s(0.78), s(0.67)];

  const frontApex = [s(0.41), s(0.32)];
  const frontLeft = [s(0.22), s(0.67)];
  const frontRight = [s(0.63), s(0.67)];

  return (u, v) => {
    if (
      inTriangle(
        u,
        v,
        frontApex[0],
        frontApex[1],
        frontLeft[0],
        frontLeft[1],
        frontRight[0],
        frontRight[1]
      )
    ) {
      return [255, 255, 255, 255];
    }

    if (
      inTriangle(
        u,
        v,
        backApex[0],
        backApex[1],
        backLeft[0],
        backLeft[1],
        backRight[0],
        backRight[1]
      )
    ) {
      return [209, 250, 229, 255];
    }

    const t = Math.min(1, Math.max(0, v));
    return [
      Math.round(16 + (4 - 16) * t),
      Math.round(185 + (120 - 185) * t),
      Math.round(129 + (87 - 129) * t),
      255,
    ];
  };
}

function encodePng(size, renderPixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const samples = 2; // 2x2 anti-aliasing

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / size;
          const v = (y + (sy + 0.5) / samples) / size;
          const px = renderPixel(u, v);
          r += px[0];
          g += px[1];
          b += px[2];
          a += px[3];
        }
      }

      const n = samples * samples;
      const off = rowStart + 1 + x * 4;
      raw[off] = Math.round(r / n);
      raw[off + 1] = Math.round(g / n);
      raw[off + 2] = Math.round(b / n);
      raw[off + 3] = Math.round(a / n);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8 bit
  ihdr[9] = 6; // RGBA

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.mkdirSync(publicDir, { recursive: true });

const targets = [
  { file: 'pwa-192x192.png', size: 192, scale: 1.18 },
  { file: 'pwa-512x512.png', size: 512, scale: 1.18 },
  { file: 'pwa-maskable-512x512.png', size: 512, scale: 1.0 },
  { file: 'apple-touch-icon.png', size: 180, scale: 1.15 },
];

for (const t of targets) {
  const outPath = path.join(publicDir, t.file);
  const png = encodePng(t.size, createIconPixelRenderer(t.scale));
  fs.writeFileSync(outPath, png);
  console.log(`Utworzono ${t.file} (${t.size}x${t.size}, ${png.length} B)`);
}
