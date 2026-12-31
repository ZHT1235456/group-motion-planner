import { makeRoutes, distanceToSegment } from '../simulation/routes.ts'
import { maxAgents } from '../simulation/scenes.ts'
import type { Point } from '../simulation/scenes.ts'

// Only for placing background scenery. Reserve every possible approach so
// that adding a vehicle never requires moving a visible rock or tree.
export function reserveCorridors(mode: 'sea' | 'forest', chain: boolean) {
  const paths = makeRoutes(mode, maxAgents, chain ? 'chain' : 'single')
  const sections: { left: number; right: number; near: number; far: number; points: Point[] }[] = []
  for (const path of paths) {
    for (let first = 0; first < path.points.length - 1; first += 24) {
      const points = path.points.slice(first, first + 25)
      const xs = points.map((p) => p.x),
        zs = points.map((p) => p.z)
      sections.push({
        points,
        left: Math.min(...xs),
        right: Math.max(...xs),
        near: Math.min(...zs),
        far: Math.max(...zs),
      })
    }
  }
  return (x: number, z: number, clearance: number) => {
    const o = { x, z, r: 0 }
    for (const span of sections) {
      if (
        span.left > x + clearance ||
        span.right < x - clearance ||
        span.near > z + clearance ||
        span.far < z - clearance
      )
        continue
      for (let i = 1; i < span.points.length; i++)
        if (distanceToSegment(span.points[i - 1], span.points[i], o) < clearance) return true
    }
    return false
  }
}
