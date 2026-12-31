import { scenarios } from '../src/simulation/encounters.ts'
import { modes, ranges, sizes, ids } from '../src/simulation/scenes.ts'
import { simulate } from '../src/simulation/planner.ts'
for (const scenario of scenarios)
  for (const mode of modes)
    for (const count of sizes)
      for (const range of ranges) {
        const cfg = { mode, count, range, scenario }
        const mark = performance.now()
        try {
          const r = simulate(cfg)
          console.log(
            scenario,
            mode,
            count,
            range,
            't=' + r.duration.toFixed(2),
            'min=' + r.closest.toFixed(3),
            'at=' + r.closestTime.toFixed(1),
            'ms=' + Math.round(performance.now() - mark),
            r.meetings
              .map((e) => e.time.toFixed(1) + 's:' + e.members.map((i) => ids[i]).join('+'))
              .join(' / '),
          )
        } catch (e) {
          console.log(scenario, mode, count, range, 'FAIL', e.message)
          process.exitCode = 1
        }
      }
