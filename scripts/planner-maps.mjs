// Export static scene inputs only. Never bake a planned route, event or state.
import { readFileSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { reefs, lightRock, islets, buoys, trunks, maxAgents } from '../src/simulation/scenes.ts'
import {
  channel,
  channelTower,
  channelIslets,
  channelBuoys,
  grove,
  outerRoutes,
  mission,
  singleSpan,
} from '../src/simulation/encounters.ts'
const dest = 'src-tauri/planner/src/maps.rs'
const n = (x) => (Number.isInteger(x) ? x + '.0' : String(x))
const tuple = (a) => '(' + a.map(n).join(', ') + ')'
const lines = [
  '// Generated with node scripts/planner-maps.mjs from shared mission inputs.',
  'use super::Disc;',
]
for (const [name, map] of Object.entries({
  SEA_CHAIN: [...channel, channelTower, ...channelIslets, ...channelBuoys],
  SEA_SINGLE: [...reefs, lightRock, ...islets, ...buoys],
  FOREST_CHAIN: grove,
  FOREST_SINGLE: trunks,
})) {
  lines.push(
    'pub(super) const ' +
      name +
      ': &[Disc] = &[' +
      map.map(({ x, z, r }) => 'Disc' + tuple([x, z, r])).join(',') +
      '];',
  )
}
function gates(name, data) {
  lines.push(
    'pub(super) const ' +
      name +
      ': &[&[(f64,f64)]] = &[' +
      data.map((row) => '&[' + row.map(tuple).join(',') + ']').join(',') +
      '];',
  )
}
gates('OUTER_ROUTES', outerRoutes)
for (const mode of ['sea', 'forest']) {
  const name = mode.toUpperCase()
  for (const scene of ['chain', 'single']) {
    gates(
      name + '_' + scene.toUpperCase() + '_GATES',
      Array.from({ length: scene === 'chain' ? maxAgents : 2 }, (_, id) =>
        mission(mode, scene, id).map(({ x, z }) => [x, z]),
      ),
    )
  }
  const spans = Array.from({ length: maxAgents }, (_, id) => {
    const { inbound, outbound } = singleSpan(mode, id)
    return tuple([inbound, outbound])
  })
  lines.push('pub(super) const ' + name + '_SPANS: &[(f64,f64)] = &[' + spans.join(',') + '];')
}
const fmt = spawnSync('rustfmt', ['--edition', '2021', '--emit', 'stdout'], {
  input: lines.join('\n'),
  encoding: 'utf8',
})
if (fmt.status !== 0) throw fmt.error || new Error(fmt.stderr)
const data = fmt.stdout.replaceAll('\r', '')
if (process.argv.includes('--check')) {
  if (readFileSync(dest, 'utf8').replaceAll('\r', '') !== data)
    throw new Error('场景输入已变化，请运行 node scripts/planner-maps.mjs')
} else writeFileSync(dest, data)
