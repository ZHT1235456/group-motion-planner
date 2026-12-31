import { quadrotor } from './drone'
import { vessel } from './vessel'
import { automobile } from './coachwork'
import * as T from 'three'
import { palettes, specs } from '../simulation/scenes.ts'
import type { Mode } from '../simulation/scenes.ts'
import type { Route } from '../simulation/routes.ts'
import type { Sample } from '../simulation/planner.ts'

export class Agent {
  root = new T.Group()
  route: Route
  id: number
  mode: Mode
  yaw = 0
  updateParts: (q: Sample, t: number, yaw: number) => void
  constructor(scene: T.Object3D, mode: Mode, route: Route, id: number) {
    this.id = id
    this.route = route
    this.mode = mode
    this.root.name = specs[mode].code + '-' + (id + 1)
    const build = mode === 'road' ? automobile : mode === 'sea' ? vessel : quadrotor
    this.updateParts = build(this.root, palettes[id], id)
    scene.add(this.root)
  }
  update(q: Sample, t: number) {
    const p = q.p
    this.root.position.set(p.x, p.y, p.z)
    this.yaw = Math.PI / 2 - q.yaw
    this.root.rotation.y = this.yaw
    this.updateParts(q, t, this.yaw)
  }
}
