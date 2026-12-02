// Карта отличий снимка экрана от макета.
// node tools/design-diff/diff.mjs <макет.png> <снимок.png> <out.png>
// Зависимости (один раз): pnpm add -w -D pngjs pixelmatch
import fs from 'node:fs';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const [ref, shot, out] = process.argv.slice(2);
const a = PNG.sync.read(fs.readFileSync(ref));
const b = PNG.sync.read(fs.readFileSync(shot));
const w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
const crop = (img) => { const o = new PNG({ width: w, height: h }); PNG.bitblt(img, o, 0, 0, w, h, 0, 0); return o; };
const A = crop(a), B = crop(b), D = new PNG({ width: w, height: h });
const n = pixelmatch(A.data, B.data, D.data, w, h, { threshold: 0.12, includeAA: false, alpha: 0.35 });
fs.writeFileSync(out, PNG.sync.write(D));
console.log(JSON.stringify({ size: [w, h], differentPixels: n, share: +(n / (w * h)).toFixed(4) }));
