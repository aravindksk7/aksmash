import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const inputPath = resolve(root, 'public/assets/aksmash-logo.jpg');
const icon1024Path = resolve(root, 'public/assets/aksmash-icon-1024.png');
const icon192Path = resolve(root, 'public/assets/aksmash-icon-192.png');

mkdirSync(resolve(root, 'public/assets'), { recursive: true });

await sharp(inputPath)
  .resize(1024, 1024, { fit: 'cover', position: 'center' })
  .flatten({ background: '#090D16' })
  .removeAlpha()
  .png({ compressionLevel: 9 })
  .toFile(icon1024Path);

await sharp(inputPath)
  .resize(192, 192, { fit: 'cover', position: 'center' })
  .flatten({ background: '#090D16' })
  .removeAlpha()
  .png({ compressionLevel: 9 })
  .toFile(icon192Path);

const m1024 = await sharp(icon1024Path).metadata();
const m192 = await sharp(icon192Path).metadata();
console.log(`Generated ${icon1024Path}: ${m1024.width}x${m1024.height}, hasAlpha=${m1024.hasAlpha}`);
console.log(`Generated ${icon192Path}: ${m192.width}x${m192.height}, hasAlpha=${m192.hasAlpha}`);
