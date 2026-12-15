// Render the public brand vector at each output size. Requires Playwright Chromium
// (or set CHROME_CHANNEL=chrome). macOS also packages the Finder icon.
import { chromium } from '@playwright/test';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const ui = fileURLToPath(new URL('../', import.meta.url));
const desktop = join(ui, '../../apps/desktop/build');
const svg = await readFile(join(ui, 'public/sadhan.svg'), 'utf8');
const color = svg.match(/<rect .*?fill="([^"]+)"/)[1];
const browser = await chromium.launch({channel: process.env.CHROME_CHANNEL, args: ['--disable-gpu']});
const temp = await mkdtemp(join(tmpdir(), 'sadhan-icons-'));
const check = process.argv.includes('--check');
async function emit(file, bytes) {
  if (!check) return writeFile(file, bytes);
  if (!(await readFile(file)).equals(bytes)) throw new Error('Stale icon ' + file);
}
try {
  const page = await browser.newPage();
  async function render(size, inset = 0, opaque = false) {
    // A canvas at the exact output size avoids fractional viewport layout
    // and platform-dependent screenshot compositing in generated files.
    const png = await page.evaluate(async ({ size, inset, opaque, color, svg }) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const context = canvas.getContext('2d');
      if (opaque) {
        context.fillStyle = color;
        context.fillRect(0, 0, size, size);
      }
      const icon = new Image(size, size);
      icon.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
      await icon.decode();
      const margin = Math.round(size * inset / 100);
      context.drawImage(icon, margin, margin, size - 2 * margin, size - 2 * margin);
      return canvas.toDataURL('image/png').split(',')[1];
    }, { size, inset, opaque, color, svg });
    return Buffer.from(png, 'base64');
  }
  for (const [name, size, inset] of [
    ['icon-192', 192, 0], ['icon-512', 512, 0],
    ['icon-maskable-512', 512, 8], ['apple-touch-icon-180', 180, 4],
  ]) {
    await emit(join(ui, 'public/icons', name + '.png'), await render(size, inset, true));
  }
  // ICO directory with one embedded PNG per size.
  const sizes = [16, 32, 48];
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const parts = [header];
  let offset = header.length;
  for (const [i, size] of sizes.entries()) {
    const png = await render(size);
    const p = 6 + 16 * i;
    header[p] = header[p+1] = size;
    header.writeUInt16LE(1, p+4);
    header.writeUInt16LE(32, p+6);
    header.writeUInt32LE(png.length, p+8);
    header.writeUInt32LE(offset, p+12);
    parts.push(png);
    offset += png.length;
  }
  await emit(join(ui, 'public/favicon.ico'), Buffer.concat(parts));
  await emit(join(desktop, 'icon.png'), await render(1024, 10));
  if (!check && process.platform === 'darwin') {
    const icons = join(temp, 'Sadhan.iconset');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(icons);
    for (const pt of [16,32,128,256,512]) {
      for (const scale of [1,2]) {
        const name = 'icon_' + pt + 'x' + pt + (scale === 2 ? '@2x' : '') + '.png';
        await writeFile(join(icons, name), await render(pt * scale, 10));
      }
    }
    execFileSync('iconutil', ['-c', 'icns', icons, '-o', join(desktop, 'icon.icns')]);
  }
} finally {
  await browser.close();
  await rm(temp, { recursive: true, force: true });
}
