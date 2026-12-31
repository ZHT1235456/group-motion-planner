import sharp from 'sharp'
import { readFile, writeFile } from 'node:fs/promises'

const mark = (await readFile('public/mark.svg', 'utf8')).replace(
  '<svg ',
  '<svg x="76" y="76" width="360" height="360" ',
)
const artwork = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><defs><linearGradient id="g" x1="0" x2=".5" y1="0" y2="1"><stop stop-color="#345170"/><stop offset="1" stop-color="#132034"/></linearGradient></defs><rect width="512" height="512" rx="120" fill="url(#g)"/>' +
    mark +
    '</svg>',
)
const sizes = [16, 24, 32, 48, 64, 128, 256]
const pngs = await Promise.all(sizes.map((n) => sharp(artwork).resize(n, n).ensureAlpha().png().toBuffer()))
const header = Buffer.alloc(6 + 16 * pngs.length)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let pos = header.length
for (let i = 0; i < sizes.length; i++) {
  const n = sizes[i],
    start = 6 + 16 * i
  header[start] = header[start + 1] = n % 256
  header.writeUInt16LE(1, start + 4)
  header.writeUInt16LE(32, start + 6)
  header.writeUInt32LE(pngs[i].length, start + 8)
  header.writeUInt32LE(pos, start + 12)
  pos += pngs[i].length
  if (n === 32 || n >= 128)
    await writeFile('src-tauri/icons/' + (n === 256 ? '128x128@2x' : n + 'x' + n) + '.png', pngs[i])
}
await writeFile('src-tauri/icons/icon.ico', Buffer.concat([header, ...pngs]))
