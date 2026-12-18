// Draws the Site Log logo (a map pin with a check: the site, and the record of it) and
// writes the app's icon, splash and favicon PNGs. No dependencies: shapes are tested per
// pixel with 4x4 supersampling for smooth edges, and the PNG is encoded with zlib.
//
//   node scripts/make-icons.mjs
//
// The in-app logo (BrandMark in src/ui.tsx) is the same shape built from views, and
// assets/logo/site-log-logo.svg is the vector master.
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";

const ORANGE = [0xf2, 0x8c, 0x28]; // colors.accentFill
const INK = [0x1f, 0x24, 0x2b]; // colors.ink
const WHITE = [0xff, 0xff, 0xff];

// The mark in a unit square. The pin is a circle with a corner: the tip is r·√2 from the
// centre, so its sides meet the circle at 45°, like a rounded square turned on its point.
const PIN = { cx: 0.5, cy: 0.42, r: 0.27 };
PIN.tip = PIN.cy + PIN.r * Math.SQRT2;
const DOT_R = 0.165; // the white disc inside the pin
const CHECK = [
  [0.43, 0.425],
  [0.485, 0.48],
  [0.575, 0.37],
];
const CHECK_W = 0.03; // half the stroke width

const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
function inPin(x, y) {
  if (inCircle(x, y, PIN.cx, PIN.cy, PIN.r)) return true;
  // The point: the triangle from the tip to where its 45° sides touch the circle.
  const dy = PIN.tip - y;
  return dy >= 0 && Math.abs(x - PIN.cx) <= dy && y >= PIN.cy + PIN.r * Math.SQRT1_2;
}
function distToSegment(x, y, [ax, ay], [bx, by]) {
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  return Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay)));
}
const inCheck = (x, y) => Math.min(distToSegment(x, y, CHECK[0], CHECK[1]), distToSegment(x, y, CHECK[1], CHECK[2])) <= CHECK_W;
function inRoundedSquare(x, y, radius) {
  const qx = Math.max(Math.abs(x - 0.5) - (0.5 - radius), 0);
  const qy = Math.max(Math.abs(y - 0.5) - (0.5 - radius), 0);
  return qx * qx + qy * qy <= radius * radius;
}

// The colour at a point of the canvas (unit coords), or null for transparent.
// scale: how much of the canvas the mark spans; tile: draw the orange tile behind it.
function sample(x, y, { scale, tile, tileRadius, mono, solid }) {
  if (solid) return ORANGE;
  const mx = (x - 0.5) / scale + 0.5;
  const my = (y - 0.5) / scale + 0.5 - 0.04; // optical centre: the pin is top-heavy
  if (inPin(mx, my)) {
    if (inCircle(mx, my, PIN.cx, PIN.cy, DOT_R)) {
      // Monochrome (Android themed icons use only alpha): the disc is a hole, the check solid.
      if (inCheck(mx, my)) return mono ? WHITE : ORANGE;
      return mono ? null : WHITE;
    }
    return mono ? WHITE : INK;
  }
  if (tile && inRoundedSquare(x, y, tileRadius)) return ORANGE;
  return null;
}

function render(size, opts) {
  const n = 4; // samples per side
  const px = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sj = 0; sj < n; sj++) {
        for (let si = 0; si < n; si++) {
          const c = sample((i + (si + 0.5) / n) / size, (j + (sj + 0.5) / n) / size, opts);
          if (c) {
            r += c[0];
            g += c[1];
            b += c[2];
            a += 1;
          }
        }
      }
      const o = (j * size + i) * 4;
      // Colour averaged over the covered samples; coverage becomes alpha.
      px[o] = a ? Math.round(r / a) : 0;
      px[o + 1] = a ? Math.round(g / a) : 0;
      px[o + 2] = a ? Math.round(b / a) : 0;
      px[o + 3] = Math.round((a / (n * n)) * 255);
    }
  }
  return png(size, px);
}

// Minimal PNG encoder: RGBA, 8 bits, no interlace.
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const out = new URL("../assets/images/", import.meta.url);
mkdirSync(out, { recursive: true });
const files = {
  // iOS and the store icon: a full square (the OS rounds the corners).
  "icon.png": render(1024, { scale: 0.92, tile: true, tileRadius: 0 }),
  // Android adaptive icon: the mark inside the 66% safe zone, on the orange background layer.
  "android-icon-foreground.png": render(1024, { scale: 0.62, tile: false }),
  "android-icon-background.png": render(1024, { scale: 1, tile: true, tileRadius: 0, solid: true }),
  "android-icon-monochrome.png": render(1024, { scale: 0.62, tile: false, mono: true }),
  // Splash: the tile on the ink background (see app.json).
  "splash-icon.png": render(1024, { scale: 0.8, tile: true, tileRadius: 0.24 }),
  "favicon.png": render(48, { scale: 0.95, tile: true, tileRadius: 0.24 }),
};
for (const [name, data] of Object.entries(files)) {
  writeFileSync(new URL(name, out), data);
  console.log(`${name}  ${data.length} bytes`);
}
