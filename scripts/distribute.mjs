import { copyFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { crc32 } from 'node:zlib'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const conf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const { productName: name, version } = conf
assert.ok(conf.app.windows[0].fullscreen)
const dst = '../发布/'
mkdirSync(dst, { recursive: true })
const root = 'src-tauri/target/release/'
const items = [
  [root + 'motion-studio.exe', name + '.exe'],
  [root + 'bundle/nsis/' + name + '_' + version + '_x64-setup.exe', name + '_' + version + '_x64-安装.exe'],
  ['THIRD-PARTY-NOTICES.txt', 'THIRD-PARTY-NOTICES.txt'],
  ['使用说明.md', '使用说明.md'],
  ['局部重规划的控制障碍函数与安全交接.pdf', '局部重规划的控制障碍函数与安全交接.pdf'],
]
const records = []
for (const [src, out] of items) {
  const data = readFileSync(src)
  if (out.endsWith('.exe')) {
    assert.equal(data.toString('ascii', 0, 2), 'MZ')
    assert.equal(data.toString('ascii', data.readUInt32LE(60), data.readUInt32LE(60) + 2), 'PE')
    assert.equal(data.readUInt16LE(data.readUInt32LE(60) + 4), src.includes('/nsis/') ? 332 : 34404)
    if (src.includes('/nsis/')) {
      assert.ok(data.includes(Buffer.from('NullsoftInst')))
      assert.equal(data.readUInt32LE(data.length - 4), crc32(data.subarray(512, data.length - 4)))
    }
    records.push(createHash('sha256').update(data).digest('hex') + '  ' + out)
  }
  copyFileSync(src, dst + out)
  assert.ok(readFileSync(dst + out).equals(data))
  console.log(out, data.length, 'bytes')
}
writeFileSync(dst + 'SHA256SUMS.txt', records.join('\n') + '\n')
