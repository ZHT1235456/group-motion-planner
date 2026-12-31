import type { Stage, Layers } from '../world/stage'
import { ids, palettes } from '../simulation/scenes.ts'
import type { Options, Meeting, Sample } from '../simulation/planner.ts'
import { region, phase, activeRecord } from './records'

type TagPoint = { x: number; y: number }
interface Card {
  root: HTMLElement
  button: HTMLButtonElement
  path: SVGPathElement
  key: string
  side: number
  dx: number
  dy: number
}
// The annotated point is the local prediction that led to braking, never
// the actual position of a vehicle or a future arrival on a timeline.
export class ContactLayer {
  private host: HTMLElement
  private cards = new Map<Meeting, Card>()
  constructor(host: HTMLElement) {
    this.host = host
  }
  private newCard() {
    const el = document.createElement('div')
    el.className = 'contact'
    el.innerHTML = `<div class="locator"><i></i><b></b><u></u></div>
    <svg class="leader" width="1" height="1"><path stroke="currentColor" fill="none" stroke-width="1.25"/></svg>
    <button data-contact="show" aria-label="打开本次交会记录"></button>`
    this.host.append(el)
    return {
      root: el,
      button: el.querySelector('button')!,
      path: el.querySelector('path')!,
      key: '',
      side: 0,
      dx: 0,
      dy: 0,
    }
  }
  update(
    stage: Stage,
    events: Meeting[],
    cfg: Options,
    time: number,
    frame: Sample[],
    tags: TagPoint[],
    radio: Layers['radio'],
    panel: string,
    hidden: boolean,
    blocks: DOMRect[],
  ) {
    const width = stage.width,
      height = stage.height
    const active =
      radio === 'off' || hidden || panel || stage.cameraMode === 'follow'
        ? []
        : events.filter((m) => activeRecord(m, events, time))
    for (const [event, card] of this.cards)
      if (!active.includes(event)) {
        card.root.remove()
        this.cards.delete(event)
      }
    if (!active.length) return
    const projections = active.map(({ conflict: p }) => stage.project(p.x, p.y + 0.12, p.z))
    const avoid: TagPoint[] = tags.map(({ x, y }) => ({ x, y: y - 11 }))
    for (const a of projections) if (a.visible) avoid.push(a)
    for (let i = 0; i < frame.length; i++) {
      const p = stage.screen(i)
      if (!p.visible) continue
      avoid.push({ x: p.x, y: p.y + 9 })
    }
    const taken: (TagPoint & { w: number; h: number })[] = []
    for (const [i, m] of active.entries()) {
      const anchor = projections[i]
      const card = this.cards.get(m) ?? this.newCard()
      this.cards.set(m, card)
      const inView =
        anchor.visible && anchor.x > 32 && anchor.x < width - 32 && anchor.y > 95 && anchor.y < height - 60
      card.root.hidden = !inView
      if (!inView) continue
      const index = events.indexOf(m) + 1,
        state = phase(m, events, time)
      const signature = index + state + cfg.mode
      if (card.key !== signature) {
        card.key = signature
        card.root.dataset.step = state
        const name = region(m, cfg) || '临时组'
        const label = state === 'braking' ? '减速' : state === 'negotiating' ? '协商' : '通行'
        const members = m.members.map((i) => `<i style="--color:${palettes[i]}">${ids[i]}</i>`).join('')
        card.button.innerHTML = `<div><b>第 ${index} 轮</b><span>${name}</span><em>${label}中</em></div><small>${members}</small>`
        card.button.setAttribute('aria-label', name + '，第' + index + '轮，' + label + '中，打开交互记录')
      }
      // Pick the least obstructed side. A preference for the previous
      // placement prevents flicker as labels move past the note.
      let best = Infinity
      const w = m.members.length < 4 ? 168 : 198
      const h = 52 + 18 * (Math.ceil(m.members.length / 4) - 1)
      const horizontal = w / 2 + 61
      const prevX = card.dx,
        prevY = card.dy
      for (const offset of [horizontal, -horizontal, 0, horizontal + 92, -horizontal - 92])
        for (const dy of [-86, 78, -139, 128, -42, 47, 174, -185, 211, -221]) {
          const side = Math.sign(offset),
            dx = offset,
            x = anchor.x + dx,
            y = anchor.y + dy
          if (!side && Math.abs(dy) < 74) continue
          let cost =
            Math.abs(dy) / 8 + (dy > 0 ? 4 : 0) + (side ? 0 : 8) + (Math.abs(dx) > horizontal ? 14 : 0)
          if (x - w / 2 < 13 || x + w / 2 > width - 13 || y < 86 + h / 2 || y > height - 10 - h / 2)
            cost += 300
          if (
            blocks.some(
              (b) =>
                x + w / 2 > b.left - 10 &&
                x - w / 2 < b.right + 10 &&
                y + h / 2 > b.top - 10 &&
                y - h / 2 < b.bottom + 10,
            )
          )
            cost += 190
          if (avoid.some((q) => Math.abs(q.x - x) < w / 2 + 26 && Math.abs(q.y - y) < 20 + h / 2)) cost += 120
          if (
            taken.some((q) => Math.abs(q.x - x) < (q.w + w) / 2 + 8 && Math.abs(q.y - y) < (q.h + h) / 2 + 13)
          )
            cost += 260
          // Prefer a clear leader as well as a clear rectangular card.
          if (cost < 100) {
            const ax = dx - side * (w / 2 + 18),
              ay = side ? dy : dy - (Math.sign(dy) * h) / 2
            if (
              tags.some((q) => {
                const vx = q.x - anchor.x,
                  vy = q.y - 11 - anchor.y
                const u = Math.min(1, Math.max(0, (ax * vx + ay * vy) / (ax * ax + ay * ay)))
                return Math.abs(vx - ax * u) < 22 && Math.abs(vy - ay * u) < 13
              })
            )
              cost += 28
          }
          if (prevX === dx && prevY === dy) cost -= 16
          if (cost < best) {
            best = cost
            card.dx = dx
            card.dy = dy
            card.side = side
          }
        }
      const { dx, dy, side } = card
      card.button.hidden = best >= 100
      card.path.style.display = card.button.hidden ? 'none' : ''
      if (!card.button.hidden) {
        const tip = dx - (side * w) / 2
        const tipY = side ? dy : dy - Math.sign(dy) * (h / 2)
        const x = anchor.x + dx,
          y = anchor.y + dy
        taken.push({ x, y, w, h })
        card.path.setAttribute(
          'd',
          'M' + side * 10 + ' ' + Math.sign(dy) * 10 + ' L' + (tip - side * 18) + ' ' + tipY + ' H' + tip,
        )
        card.button.style.width = w + 'px'
        card.button.style.height = h + 'px'
        card.button.style.transform = 'translate3d(' + (dx - w / 2) + 'px,' + (dy - h / 2) + 'px,0)'
      }
      card.root.style.transform =
        'translate3d(' + Math.round(anchor.x) + 'px,' + Math.round(anchor.y) + 'px,0)'
      card.root.style.setProperty('--turn', Math.round((time - m.time) * 50) + 'deg')
    }
  }
}
