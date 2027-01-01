import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

// Collect notices from the exact dependency set installed on this build
// machine. Keep shared licence texts only once, including all attributions.
const table = []
const texts = new Map()
function add(name, version, licence, source, dir, files) {
  const refs = []
  for (const file of files) {
    const location = path.join(dir, file)
    if (!fs.existsSync(location) || !fs.statSync(location).isFile()) continue
    const text = fs.readFileSync(location, 'utf8').replaceAll('\r', '').trim()
    if (text.length < 28) continue
    if (!texts.has(text)) texts.set(text, texts.size + 1)
    refs.push(texts.get(text))
  }
  table.push(
    [name + ' ' + version, licence, source, refs.length ? '[' + refs.join(', ') + ']' : '']
      .filter(Boolean)
      .join('  |  '),
  )
}
for (const name of ['three', 'lucide', '@fontsource/ibm-plex-mono', '@tauri-apps/api']) {
  const dir = 'node_modules/' + name
  const pkg = JSON.parse(fs.readFileSync(dir + '/package.json', 'utf8'))
  const source = 'https://www.npmjs.com/package/' + name + '/v/' + pkg.version
  add(name, pkg.version, pkg.license, source, dir, ['LICENSE', 'LICENSE-MIT', 'LICENSE-APACHE-2.0'])
}
const meta = JSON.parse(
  execFileSync(
    'cargo',
    [
      'metadata',
      '--format-version',
      '1',
      '--manifest-path',
      'src-tauri/Cargo.toml',
      '--locked',
      '--offline',
      '--filter-platform',
      'x86_64-pc-windows-msvc',
    ],
    { maxBuffer: 12e6 },
  ),
)
for (const pkg of meta.packages) {
  if (!pkg.source) continue
  const dir = path.dirname(pkg.manifest_path)
  const files = fs
    .readdirSync(dir)
    .filter((n) => /^(LICENSE|COPYRIGHT|COPYING|NOTICE|LICENCE)([.\-_]|$)/i.test(n))
  const src = 'https://crates.io/crates/' + pkg.name + '/' + pkg.version
  add(pkg.name, pkg.version, pkg.license, src, dir, files)
}
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version
const title = '多智能体分组运动规划 ' + version + '  ·  Third-party notices'
const textureNotice = [
  'Surface textures from Poly Haven, CC0 1.0 Universal',
  'https://polyhaven.com/license',
  'https://creativecommons.org/publicdomain/zero/1.0/',
  'Aerial Grass Rock, diffuse 1K | https://polyhaven.com/a/aerial_grass_rock',
  'Asphalt 02, diffuse 1K | https://polyhaven.com/a/asphalt_02',
  'Bark Brown 01, diffuse 1K | https://polyhaven.com/a/bark_brown_01',
  'Forest Floor, diffuse 1K | https://polyhaven.com/a/forest_floor',
  'Rock Face 03, diffuse and OpenGL normal map 1K | https://polyhaven.com/a/rock_face_03',
].join('\n')
const preface =
  'Includes the front-end runtime packages, bundled fonts and icons, and the Cargo dependency inventory for the Windows target (including build dependencies).\nThe package source URLs refer to the unmodified upstream versions. Licence identifiers and texts retain their upstream wording.'
const result =
  title +
  '\n\n' +
  preface +
  '\n\n' +
  textureNotice +
  '\n\n' +
  table.join('\n') +
  '\n\n' +
  [...texts.entries()].map(([text, id]) => '========== [' + id + '] ==========\n\n' + text).join('\n\n') +
  '\n'
fs.writeFileSync('docs/THIRD-PARTY-NOTICES.txt', result, 'utf8')
console.log(table.length + ' dependencies, ' + texts.size + ' local notice texts')
