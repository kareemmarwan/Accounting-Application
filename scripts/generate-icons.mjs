import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const SOURCE = join(process.cwd(), "public", "icons", "icon.png");
const outDir = join(process.cwd(), "public", "icons");
mkdirSync(outDir, { recursive: true });

const master = sharp(SOURCE);

const meta = await master.metadata();
if (!meta.width || !meta.height) {
  throw new Error("icon.png غير صالح — لا يمكن قراءة أبعاده");
}
if (meta.width !== meta.height) {
  throw new Error("icon.png يجب أن يكون مربعاً");
}

async function writeAny(size) {
  const buf = await sharp(SOURCE)
    .resize(size, size, { fit: "cover", position: "centre" })
    .png({ compressionLevel: 9 })
    .toBuffer();
  writeFileSync(join(outDir, `icon-${size}.png`), buf);
}

async function edgeBackground() {
  const { data, info } = await sharp(SOURCE)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const sample = (x, y) => {
    const i = (y * width + x) * channels;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const points = [
    sample(0, 0),
    sample(width - 1, 0),
    sample(0, height - 1),
    sample(width - 1, height - 1),
    sample(Math.floor(width / 2), 0),
    sample(0, Math.floor(height / 2)),
    sample(width - 1, Math.floor(height / 2)),
    sample(Math.floor(width / 2), height - 1)
  ];
  const sum = points.reduce((acc, [r, g, b]) => [acc[0] + r, acc[1] + g, acc[2] + b], [0, 0, 0]);
  return sum.map((v) => Math.round(v / points.length));
}

async function writeMaskable(size) {
  const safeRatio = 0.8;
  const inner = Math.round(size * safeRatio);
  const buf = await sharp(SOURCE)
    .resize(inner, inner, { fit: "cover", position: "centre" })
    .png()
    .toBuffer();
  const [r, g, b] = await edgeBackground();
  const composed = await sharp({
    create: { width: size, height: size, channels: 4, background: { r, g, b, alpha: 1 } }
  })
    .composite([{ input: buf, gravity: "centre" }])
    .png({ compressionLevel: 9 })
    .toBuffer();
  writeFileSync(join(outDir, `icon-maskable-${size}.png`), composed);
}

async function writeFavicon(size) {
  const buf = await sharp(SOURCE)
    .resize(size, size, { fit: "cover", position: "centre" })
    .png({ compressionLevel: 9 })
    .toBuffer();
  writeFileSync(join(outDir, `favicon-${size}.png`), buf);
}

for (const size of [192, 512]) {
  await writeAny(size);
  await writeMaskable(size);
}
for (const size of [32, 180]) {
  await writeFavicon(size);
}

console.log("تم توليد الأيقونات من icon.png في public/icons");
