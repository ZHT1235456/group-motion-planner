// Run in our dev build. Measure actual mesh vertices in world coordinates,
// excluding only translucent ground decals and the rotor blur, which do not
// represent solid material. Include the bank, suspension and rotor motion.
export function measureModel(radius) {
  const s = window.studio,
    stage = s.stage
  const t0 = s.time
  const p = stage.actors[0].root.position.clone()
  let maxSq = 0,
    count = 0,
    point
  let minY = Infinity,
    maxY = -Infinity
  for (let i = 0; i <= 40; i++) {
    const time = i * (s.run.cfg.scenario === 'chain' ? 1.1 : 0.83)
    s.jump(time)
    for (const o of stage.actors) {
      const state = s.frame[o.id]
      o.update(state, time)
      o.root.updateMatrixWorld(true)
      o.root.traverse((m) => {
        if (!m.isMesh || m.material.transparent) return
        const pos = m.geometry.attributes.position
        count += pos.count
        for (let v = 0; v < pos.count; v++) {
          p.fromBufferAttribute(pos, v).applyMatrix4(m.matrixWorld).sub(o.root.position)
          const d = p.x * p.x + p.z * p.z + (stage.mode === 'forest' ? p.y * p.y : 0)
          minY = Math.min(minY, p.y)
          maxY = Math.max(maxY, p.y)
          if (d > maxSq) {
            maxSq = d
            point = p.toArray()
          }
        }
      })
    }
  }
  s.jump(t0)
  s.draw()
  return { max: Math.sqrt(maxSq), radius, point, count, minY, maxY }
}
