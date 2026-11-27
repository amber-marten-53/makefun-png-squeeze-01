import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { createRequire } from 'node:module';

const { compress } = createRequire(import.meta.url)('./deflate.node') as { compress: (input: Buffer, level: number) => Buffer };

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.allocUnsafe(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function decode(bytes: Buffer) {
  if (!bytes.subarray(0, 8).equals(SIGNATURE)) throw new Error('bad PNG signature');
  let width = 0, height = 0, colorType = -1;
  const idats: Buffer[] = [];
  for (let at = 8; at < bytes.length;) {
    const size = bytes.readUInt32BE(at);
    const type = bytes.toString('ascii', at + 4, at + 8);
    const data = bytes.subarray(at + 8, at + 8 + size);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
      if (data[8] !== 8 || colorType !== 6 || data[12] !== 0) throw new Error('expected non-interlaced 8-bit RGBA PNG');
    } else if (type === 'IDAT') idats.push(data);
    at += size + 12;
    if (type === 'IEND') break;
  }
  if (!width || !height || colorType !== 6) throw new Error('missing RGBA image header');
  const stride = width * 4;
  const raw = inflateSync(Buffer.concat(idats));
  if (raw.length !== height * (stride + 1)) throw new Error('unexpected PNG scanline size');
  const rgba = Buffer.allocUnsafe(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? rgba[dst + x - 4] : 0;
      const up = y ? rgba[dst + x - stride] : 0;
      const upperLeft = y && x >= 4 ? rgba[dst + x - stride - 4] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) predictor = paeth(left, up, upperLeft);
      else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
      rgba[dst + x] = (raw[src + x] + predictor) & 255;
    }
  }
  return { rgba, width, height };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c);
  return da <= db && da <= dc ? a : db <= dc ? b : c;
}

function paletteFor(rgba: Buffer) {
  const colors = new Map<number, number>();
  const palette: number[] = [];
  const alpha: number[] = [];
  const indices = Buffer.allocUnsafe(rgba.length / 4);
  for (let p = 0, q = 0; p < rgba.length; p += 4, q++) {
    const key = (((rgba[p] << 24) | (rgba[p + 1] << 16) | (rgba[p + 2] << 8) | rgba[p + 3]) >>> 0);
    let index = colors.get(key);
    if (index === undefined) {
      if (palette.length === 768) return null;
      index = palette.length / 3;
      colors.set(key, index);
      palette.push(rgba[p], rgba[p + 1], rgba[p + 2]);
      alpha.push(rgba[p + 3]);
    }
    indices[q] = index;
  }
  let lastAlpha = alpha.length;
  while (lastAlpha && alpha[lastAlpha - 1] === 255) lastAlpha--;
  return {
    type: 3,
    bpp: 1,
    samples: indices,
    palette: Buffer.from(palette),
    transparency: lastAlpha ? Buffer.from(alpha.slice(0, lastAlpha)) : null,
  };
}

function representation(rgba: Buffer) {
  let opaque = true, gray = true;
  for (let p = 0; p < rgba.length; p += 4) {
    if (rgba[p + 3] !== 255) opaque = false;
    if (rgba[p] !== rgba[p + 1] || rgba[p] !== rgba[p + 2]) gray = false;
  }
  let type: number, bpp: number;
  if (gray) { type = opaque ? 0 : 4; bpp = opaque ? 1 : 2; }
  else { type = opaque ? 2 : 6; bpp = opaque ? 3 : 4; }
  const samples = Buffer.allocUnsafe(rgba.length / 4 * bpp);
  for (let p = 0, q = 0; p < rgba.length; p += 4, q += bpp) {
    samples[q] = rgba[p];
    if (bpp === 2) samples[q + 1] = rgba[p + 3];
    else if (bpp === 3) { samples[q + 1] = rgba[p + 1]; samples[q + 2] = rgba[p + 2]; }
    else if (bpp === 4) rgba.copy(samples, q, p, p + 4);
  }
  const base = { type, bpp, samples, palette: null as Buffer | null, transparency: null as Buffer | null };
  const palette = paletteFor(rgba);
  const palettes = palette ? [palette] : [];
  if (palette) {
    const counts = new Uint32Array(palette.palette.length / 3);
    for (const index of palette.samples) counts[index]++;
    for (const order of ['frequency', 'luminance']) {
      const indices = Array.from(counts, (_, i) => i);
      const lum = (i: number) => 299 * palette.palette[3 * i] + 587 * palette.palette[3 * i + 1] + 114 * palette.palette[3 * i + 2];
      const alpha = (i: number) => palette.transparency?.[i] ?? 255;
      indices.sort((a, b) => (alpha(a) === 255 ? 1 : 0) - (alpha(b) === 255 ? 1 : 0) || alpha(a) - alpha(b) || (order === 'frequency' ? counts[b] - counts[a] : lum(a) - lum(b)) || a - b);
      const remap = new Uint8Array(counts.length), plte = Buffer.allocUnsafe(palette.palette.length), trns = Buffer.alloc(counts.length, 255);
      let lastAlpha = 0;
      for (let i = 0; i < indices.length; i++) {
        const old = indices[i];
        remap[old] = i;
        palette.palette.copy(plte, i * 3, old * 3, old * 3 + 3);
        trns[i] = alpha(old);
        if (trns[i] !== 255) lastAlpha = i + 1;
      }
      palettes.push({ type: 3, bpp: 1, samples: Buffer.from(palette.samples.map((i) => remap[i])), palette: plte, transparency: lastAlpha ? trns.subarray(0, lastAlpha) : null });
    }
  }
  return [base, ...palettes];
}

function filtered(samples: Buffer, width: number, height: number, bpp: number, mode: number): Buffer {
  const stride = width * bpp, rowSize = stride + 1;
  const raw = Buffer.allocUnsafe(height * rowSize);
  const trial = mode >= 5 ? Array.from({ length: 5 }, (_, t) => {
    const row = Buffer.allocUnsafe(rowSize);
    row[0] = t;
    return row;
  }) : null;
  const seen = mode === 6 ? new Uint32Array(65536) : null;
  let stamp = 0;
  for (let y = 0; y < height; y++) {
    const row = y * stride, out = y * rowSize;
    let bestType = mode, bestScore = Infinity;
    const first = mode >= 5 ? 0 : mode, last = mode >= 5 ? 4 : mode;
    const before = raw.subarray(Math.max(0, out - 32768), out);
    for (let t = first; t <= last; t++) {
      const target = mode >= 5 ? trial![t].subarray(1) : raw.subarray(out + 1, out + rowSize);
      let score = 0;
      for (let x = 0; x < stride; x++) {
        const left = x >= bpp ? samples[row + x - bpp] : 0;
        const up = y ? samples[row + x - stride] : 0;
        const upperLeft = y && x >= bpp ? samples[row + x - stride - bpp] : 0;
        const predictor = t === 0 ? 0 : t === 1 ? left : t === 2 ? up : t === 3 ? (left + up) >> 1 : paeth(left, up, upperLeft);
        const value = (samples[row + x] - predictor) & 255;
        target[x] = value;
        if (mode === 5) score += value < 128 ? value : 256 - value;
      }
      if (mode === 6) {
        stamp++;
        for (let x = 1; x < stride; x++) {
          const pair = (target[x - 1] << 8) | target[x];
          if (seen![pair] !== stamp) { seen![pair] = stamp; score++; }
        }
      } else if (mode === 7) {
        score = deflateSync(trial![t], { level: 4, memLevel: 8, dictionary: before }).length;
      }
      if (mode < 5 || score < bestScore) {
        bestType = t;
        bestScore = score;
        if (mode < 5) break;
      }
    }
    raw[out] = bestType;
    if (mode >= 5) trial![bestType].copy(raw, out);
  }
  return raw;
}

function encode(width: number, height: number, rep: ReturnType<typeof representation>[number]): Buffer {
  let best: Buffer | null = null;
  let bestSize = Infinity;
  let bestRaw: Buffer | null = null;
  const ranked: { raw: Buffer, size: number }[] = [];
  for (let mode = 0; mode <= 7; mode++) {
    const scanlines = filtered(rep.samples, width, height, rep.bpp, mode);
    let modeSize = Infinity;
    for (const compressed of [
      deflateSync(scanlines, { level: 9, memLevel: 9, strategy: 0 }),
      deflateSync(scanlines, { level: 9, memLevel: 9, strategy: 1 }),
    ]) {
      modeSize = Math.min(modeSize, compressed.length);
      if (compressed.length < bestSize) { best = compressed; bestSize = compressed.length; bestRaw = scanlines; }
    }
    ranked.push({ raw: scanlines, size: modeSize });
    ranked.sort((a, b) => a.size - b.size);
    if (ranked.length > 2) ranked.pop();
  }
  for (const { raw } of ranked) {
    const compressed = compress(raw, 12);
    if (compressed.length < bestSize) { best = compressed; bestSize = compressed.length; }
  }
  for (const strategy of [0, 1]) {
    const compressed = deflateSync(bestRaw!, { level: 9, memLevel: 8, strategy });
    if (compressed.length < bestSize) { best = compressed; bestSize = compressed.length; }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = rep.type;
  const chunks = [chunk('IHDR', header)];
  if (rep.palette) chunks.push(chunk('PLTE', rep.palette));
  if (rep.transparency) chunks.push(chunk('tRNS', rep.transparency));
  chunks.push(chunk('IDAT', best!));
  chunks.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat([SIGNATURE, ...chunks]);
}

for (const id of readdirSync(INPUT).sort()) {
  const { rgba, width, height } = decode(readFileSync(join(INPUT, id, 'image.png')));
  const candidates = representation(rgba).map((rep) => encode(width, height, rep));
  candidates.sort((a, b) => a.length - b.length);
  const dir = join(OUTPUT, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'image.png'), candidates[0]);
}
