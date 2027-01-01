import { copyFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const conf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const { productName: name, version } = conf
assert.ok(conf.app.windows[0].fullscreen)
assert.equal(conf.bundle.active, false)
assert.equal(version, JSON.parse(readFileSync('package.json', 'utf8')).version)
// The notice header carries the product version even when dependencies are unchanged.
await import('./notices.mjs')
const dst = '../发布/'
mkdirSync(join(dst, '资料'), { recursive: true })
const executable = 'src-tauri/target/release/motion-studio.exe'
const items = [
  [executable, name + '-' + version + '.exe'],
  ...['THIRD-PARTY-NOTICES.txt', '使用说明.md', '局部重规划的控制障碍函数与安全交接.pdf'].map((file) => [
    'docs/' + file,
    '资料/' + file,
  ]),
]
const records = []
for (const [src, out] of items) {
  const data = readFileSync(src)
  if (out.endsWith('.exe')) {
    assert.equal(data.toString('ascii', 0, 2), 'MZ')
    assert.equal(data.toString('ascii', data.readUInt32LE(60), data.readUInt32LE(60) + 2), 'PE')
    assert.equal(data.readUInt16LE(data.readUInt32LE(60) + 4), 0x8664)
    assert.ok(data.includes(Buffer.from(version, 'utf16le')), 'Executable version mismatch')
  }
  if (!existsSync(dst + out) || !readFileSync(dst + out).equals(data)) copyFileSync(src, dst + out)
  assert.ok(readFileSync(dst + out).equals(data))
  records.push(createHash('sha256').update(data).digest('hex') + '  ' + out)
  console.log(out, data.length, 'bytes')
}
writeFileSync(join(dst, '资料', 'SHA256SUMS.txt'), records.join('\n') + '\n')
