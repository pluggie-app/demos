import { deflateSync } from "node:zlib";

export type Rgb = readonly [number, number, number];

const WIDTH = 480;
const HEIGHT = 360;

function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A stable 32-bit hash, so the same product always gets the same picture. */
export function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Two colours and a shape derived from a seed word; the picture is original, generated art. */
export function paletteFor(seed: string): { a: Rgb; b: Rgb; shape: number } {
  const h = hash(seed);
  const channel = (shift: number, base: number): number => base + ((h >>> shift) % 90);
  return {
    a: [channel(0, 150), channel(8, 120), channel(16, 110)],
    b: [channel(4, 60), channel(12, 70), channel(20, 90)],
    shape: h % 3,
  };
}

/** Draws a gradient with one large shape (disc, arch or stripes) and returns a PNG. */
export function makePng(seed: string): Buffer {
  const { a, b, shape } = paletteFor(seed);
  const raw = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
  const cx = WIDTH * 0.5;
  const cy = HEIGHT * 0.58;
  for (let y = 0; y < HEIGHT; y++) {
    const row = y * (WIDTH * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < WIDTH; x++) {
      const t = (x / WIDTH + y / HEIGHT) / 2;
      const px: number[] = a.map((v, i) => v + (b[i]! - v) * t);
      const dx = x - cx;
      const dy = y - cy;
      const inside =
        shape === 0
          ? dx * dx + dy * dy < 90 * 90
          : shape === 1
            ? Math.abs(dx) < 70 && (dy > 0 ? dy < 90 : dx * dx + dy * dy < 70 * 70)
            : Math.abs(dx) < 110 && Math.abs(dy) < 80 && Math.floor((x + y) / 18) % 2 === 0;
      const lift = inside ? 0.72 : 0;
      for (let i = 0; i < 3; i++) {
        raw[row + 1 + x * 3 + i] = Math.round(px[i]! + (255 - px[i]!) * lift);
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(WIDTH, 0);
  ihdr.writeUInt32BE(HEIGHT, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
