import type { Mode, Spec } from '../simulation/scenes.ts'
import type { Body } from '../simulation/body.ts'
import type { Sample } from '../simulation/planner.ts'
import { barriers, gain, reserve, physicsStep } from '../simulation/barrier.ts'
import { ids, specs } from '../simulation/scenes.ts'
import { norm } from '../simulation/curve.ts'
import { constraints } from '../simulation/constraints.ts'
import { elevation } from './drawings'

const degrees = 180 / Math.PI
const models = {
  road: '非完整约束车辆',
  sea: '欠驱动船舶',
  forest: '四旋翼推力轴模型',
}
const fields = {
  road: [
    ['纵向加速度', 'm/s²'],
    ['航向角速度', '°/s'],
    ['航向', '°'],
  ],
  sea: [
    ['纵荡速度', 'm/s'],
    ['横荡速度', 'm/s'],
    ['艏摇角速度', '°/s'],
  ],
  forest: [
    ['比推力', 'm/s²'],
    ['推力轴倾角', '°'],
    ['比推力变化率', 'm/s³'],
  ],
}
function readings(q: Body) {
  const d = q.drive
  switch (d.kind) {
    case 'road':
      return [
        d.acceleration,
        d.yawRate * degrees,
        (Math.round(((((q.yaw * degrees + 90) % 360) + 360) % 360) * 10) / 10) % 360,
      ]
    case 'sea':
      return [d.surge, d.sway, d.yawRate * degrees]
    case 'forest':
      return [norm(d.thrust), d.tilt * degrees, norm(d.jerk)]
  }
}
export class DynamicsDisplay {
  private values: HTMLElement[] = []
  private screen = document.getElementById('agent-barrier')!
  configure(mode: Mode, spec: Spec) {
    const view = document.getElementById('drive-data')!
    view.setAttribute('aria-label', models[mode])
    view.innerHTML = fields[mode]
      .map(
        ([title, unit]) =>
          '<div><small>' + title + '</small><span><b></b> <em>' + unit + '</em></span></div>',
      )
      .join('')
    this.values = [...view.querySelectorAll('b')]
    const { road, sea, forest } = constraints
    const order = barriers[mode].order === 2 ? '二阶 HOCBF' : '三阶 HOCBF'
    this.screen.querySelector('small')!.textContent = order
    const rows = [
      ['包络半径', spec.radius.toFixed(2) + ' m'],
      ['参考巡航速度', spec.topSpeed.toFixed(2) + ' m/s'],
      ['沿线变速上限', spec.accel.toFixed(2) + ' m/s²'],
    ]
    if (mode === 'road')
      rows.push(
        ['纵向加速度上限', road.acceleration.toFixed(2) + ' m/s²'],
        ['航向角速度上限', road.yawRate.toFixed(2) + ' rad/s'],
      )
    if (mode === 'sea')
      rows.push(
        ['对地速度上限', sea.groundSpeed.toFixed(2) + ' m/s'],
        ['横荡速度上限', sea.sway.toFixed(2) + ' m/s'],
        ['艏摇角速度上限', sea.yawRate.toFixed(2) + ' rad/s'],
        ['归一化推力上限', sea.force.toFixed(2) + ' m/s²'],
        ['归一化力矩上限', sea.moment.toFixed(2) + ' rad/s²'],
      )
    if (mode === 'forest')
      rows.push(
        ['比推力上限', forest.thrust.toFixed(2) + ' m/s²'],
        ['推力轴倾角上限', Math.round(forest.tilt * degrees) + '°'],
        ['比推力变化率上限', forest.jerk.toFixed(2) + ' m/s³'],
        ['推力轴转速上限', forest.axisRate.toFixed(2) + ' rad/s'],
      )
    const safety = [
      ['连续运动约束', order],
      ['采样端点复核', '投影 DCBF'],
      ['外缘预留净距', reserve.toFixed(2) + ' m'],
      ['检查步长 / 增益', physicsStep.toFixed(2) + ' s / ' + gain + ' s⁻¹'],
    ]
    const table = (items: string[][]) =>
      items.map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')
    document.getElementById('limits')!.innerHTML = `
      <div class="limits-profile">
        <small>${specs[mode].code}</small>${elevation(mode)}
        <span>${models[mode]}</span>
      </div>
      <h3>运动参数</h3><dl>${table(rows)}</dl>
      <h3>安全约束</h3><dl>${table(safety)}</dl>`
  }
  update(q: Sample, time: number) {
    const peer = q.barrierPeer
    const desc =
      peer >= 0 ? '与 ' + ids[peer] + ' 号 · 上步余量' : time < physicsStep ? '等待首步' : '上步无直连邻居'
    const m = peer >= 0 ? (q.barrierMargin < 0.0005 ? '<0.001' : q.barrierMargin.toFixed(3)) + ' m' : '—'
    const caption = this.screen.querySelector('span')!,
      value = this.screen.querySelector('b')!
    if (caption.textContent !== desc) caption.textContent = desc
    if (value.textContent !== m) value.textContent = m
    const data = readings(q)
    this.values.forEach((el, i) => {
      const angle = fields[q.drive.kind][i][1].startsWith('°')
      const value = (Math.abs(data[i]) < (angle ? 0.05 : 0.005) ? 0 : data[i]).toFixed(angle ? 1 : 2)
      if (el.textContent !== value) el.textContent = value
    })
  }
}
