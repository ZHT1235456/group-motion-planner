import { spacing } from '../simulation/encounters.ts'
import { physicsStep } from '../simulation/barrier.ts'
import type { Options } from '../simulation/planner.ts'
import type { Meeting } from '../simulation/planner.ts'
import { ids, palettes } from '../simulation/scenes.ts'
import { icon } from './layout'

export function visibleRecords(meetings: Meeting[], time: number) {
  // The solver might have integrated a fraction of a step beyond the frame
  // that is being drawn. No event may be announced before its trigger.
  return meetings.filter((m) => m.time <= time + 1e-8)
}
type Stage = 'braking' | 'negotiating' | 'staged' | 'released' | 'updated' | 'parked'
const labels: Record<Stage, string> = {
  braking: '减速中',
  negotiating: '协商中',
  staged: '分批通行',
  released: '已放行',
  updated: '已重组',
  parked: '已停车',
}
export function phase(m: Meeting, events: Meeting[], t: number): Stage {
  const updated = events.some(
    (n) =>
      n.time > m.time &&
      n.members.some((i) => {
        const j = m.members.indexOf(i)
        return j !== -1 && n.time < (m.departures[j] ?? Infinity)
      }),
  )
  if (updated) return 'updated'
  if (t < m.stop) return 'braking'
  if (m.stoppedOnly && t >= m.commit) return 'parked'
  if (t < m.commit || !m.departures.length) return 'negotiating'
  if (t < Math.max(...m.departures)) return 'staged'
  return 'released'
}
export function activeRecord(m: Meeting, events: Meeting[], t: number) {
  const stage = phase(m, events, t)
  return stage === 'braking' || stage === 'negotiating' || stage === 'staged'
}
function chip(i: number, selected: number, release?: number) {
  return `<button data-person="${i}" title="${ids[i]} 号${release === undefined ? '' : ' · 计划放行 ' + release.toFixed(2) + ' s'}" style="--color:${palettes[i]}" aria-pressed="${i === selected}" aria-label="查看 ${ids[i]} 号"><i></i>${ids[i]}</button>`
}
function batches(m: Meeting, selected: number) {
  const groups = new Map<number, number[]>()
  m.departures.forEach((t, j) => {
    if (!groups.has(t)) groups.set(t, [])
    groups.get(t)!.push(m.members[j])
  })
  return [...groups.keys()]
    .sort((a, b) => a - b)
    .map(
      (t) =>
        `<div class="batch">${groups
          .get(t)!
          .map((id) => chip(id, selected, t))
          .join('')}</div>`,
    )
    .join(icon('arrow', 14))
}
export function region(m: Meeting, cfg: Options) {
  if (cfg.scenario !== 'chain') return ''
  const half = spacing(cfg.mode) / 2
  const section = m.conflict.x < -half ? '西侧' : m.conflict.x > half ? '东侧' : '中部'
  const unit = { road: '路口', sea: '航道', forest: '林区' }[cfg.mode]
  const { x, z } = m.conflict
  if (Math.abs(x) > 3 * half && Math.abs(z) > half)
    return (x < 0 ? '西' : '东') + (z < 0 ? '北' : '南') + unit
  return section + unit
}
// Miniature north-up snapshots. All positions and links come from the
// frame where the group formed. None follow the live vehicles afterwards.
function formation(m: Meeting, selected: number) {
  const all = m.formation
  const cx = all.reduce((sum, p) => sum + p.x, 0) / all.length
  const cz = all.reduce((sum, p) => sum + p.z, 0) / all.length
  const scale = 23 / Math.max(...all.map((p) => Math.hypot(p.x - cx, p.z - cz)), 1)
  const nodes = all.map((a, j) => ({
    x: ((a.x - cx) * scale).toFixed(1),
    z: ((a.z - cz) * scale).toFixed(1),
    id: m.members[j],
    peers: a.peers,
  }))
  const lines = nodes
    .flatMap((a, i) =>
      nodes
        .slice(i + 1)
        .filter((b) => a.peers & (1 << b.id))
        .map((b) => `<path d="M${a.x} ${a.z}L${b.x} ${b.z}"/>`),
    )
    .join('')
  const dots = nodes
    .map(
      (p) => `<g transform="translate(${p.x} ${p.z})">
   ${selected === p.id ? '<circle r="7.2" stroke="#273d57" stroke-width="1.3"/>' : ''}
   <circle r="4.4" fill="${palettes[p.id]}" stroke="#f9f9f9" stroke-width="1.45"/>
 </g>`,
    )
    .join('')
  return `<svg viewBox="-35 -35 70 70" class="formation" fill="none" stroke="#536982" aria-label="组队时的直连关系">
 <circle r="31" stroke-opacity=".39"/><circle r="27" stroke-width="3" stroke-dasharray="1 6.07" stroke-opacity=".38"/>
 <path d="M0 -34V34M-34 0H34" stroke-opacity=".28" stroke-dasharray="2 3"/>
 <g stroke-width="1.6">${lines}</g>${dots}</svg>`
}
function handoff(m: Meeting, events: Meeting[], selected: number, committed: boolean) {
  const groups = new Map<number, string[]>()
  m.previous.forEach((prior, k) => {
    if (!prior) return
    if (!groups.has(prior)) groups.set(prior, [])
    groups.get(prior)!.push(ids[m.members[k]])
  })
  const previous = [...groups]
    .map(([id, people]) => {
      const old = events[id - 1]
      const stage = m.time < old.stop ? '制动中' : m.time < old.commit ? '协商中' : '放行后'
      return `<div>第 ${id} 轮 · ${stage}<span>${people.join('、')}</span></div>`
    })
    .join('')
  const k = m.members.indexOf(selected)
  const focus =
    k < 0
      ? ''
      : `<div>${ids[selected]} 号预计停车用时<span>${(m.stopTimes[k] - m.time).toFixed(2)} s</span></div>`
  const adjusted = m.members
    .filter((_, j) => m.braking[j] < 1)
    .map((id) => ids[id])
    .join('、')
  const reason = { entry: '临时接入', barrier: '屏障预警', clearance: '间距预警', reserve: '执行备用制动' }[
    m.trigger
  ]
  const c = m.barrier
  const omitted = m.candidates.filter((id) => !m.members.includes(id))
  const waiting = committed ? (m.commit - m.acknowledgedAt!).toFixed(2) : ''
  const release = committed
    ? `
    <div>状态交换<span>${m.hops} 跳 · ${(m.hops * physicsStep).toFixed(2)} s</span></div>
    <div>停稳重算 / 全组确认<span>${m.plannedAt!.toFixed(2)} / ${m.acknowledgedAt!.toFixed(2)} s</span></div>
    <div>确认至首批放行<span>${waiting} s</span></div>
    ${c.stopRejected ? '<div>停车复核筛除时差<span>' + c.stopRejected + ' 组</span></div>' : ''}
    <div>放行段最小余量<span>${c.release.toFixed(3)} m</span></div>
    <div>对应成员与时刻<span>${c.pair.map((i) => ids[i]).join('·')} / ${c.time.toFixed(2)} s</span></div>
    ${c.refined ? '<div>放行净距复核<span>逐步细查</span></div>' : ''}
    <div title="本次搜索中排除的成员对与相对放行时差组合数 / 核验组合总数">筛除时差 / 已核验<span>${c.rejected} / ${c.tested}</span></div>`
    : ''
  return `<details class="handoff">
   <summary>${groups.size ? '计划接替' : '制动计划'}${icon('next', 12)}</summary>
   ${previous}
   <div>组队原因<span>${reason}</span></div>
   <div>触发成员<span>${m.warning.map((i) => ids[i]).join(' · ')}</span></div>
   ${omitted.length ? `<div title="本轮未参与的成员为 ${omitted.map((i) => ids[i]).join('、')} 号">实际入组 / 通信候选<span>${m.members.length} / ${m.candidates.length}</span></div>` : ''}
   <div>最迟收到停车通知<span>${(Math.max(...m.notice) - m.time).toFixed(2)} s</span></div>
   <div>预计全组停稳用时<span>${(m.stop - m.time).toFixed(2)} s</span></div>
   <div>制动段预计最小净距<span>${m.brakeGap.toFixed(3)} m</span></div>
   ${focus}
   ${adjusted ? '<div>调整制动强度<span>' + adjusted + '</span></div>' : ''}
   <div class="barrier-title">组内屏障核验<span>${c.order === 3 ? '三' : '二'}阶 HOCBF</span></div>
   <div>制动段最小余量<span>${c.brake.toFixed(3)} m</span></div>
   ${release}
  </details>`
}
function entry(m: Meeting, index: number, stage: Stage, selected: number, cfg: Options, events: Meeting[]) {
  const committed = stage === 'released' || stage === 'staged'
  const order = committed ? batches(m, selected) : m.members.map((id) => chip(id, selected)).join('')
  return `<article role="listitem" class="meeting ${stage}" data-record="${index + 1}">
    ${formation(m, selected)}<div class="record-text"><div class="record-row"><b>第 ${index + 1} 轮</b><small>${region(m, cfg)}</small><time>${m.time.toFixed(1)} s</time><span>${labels[stage]}</span></div>
   <div class="batch-row"><small>${committed ? '放行' : '成员'}</small><div class="groups">${order}</div></div>
   ${handoff(m, events, selected, committed)}</div>
  </article>`
}
export class Records {
  private previous = ''
  private list = document.getElementById('events')!
  private hint = document.getElementById('log-hint')!
  private title = document.getElementById('log-title')!
  private total = document.getElementById('log-total')!
  reset() {
    this.previous = ''
    this.list.replaceChildren()
  }
  draw(visible: Meeting[], time: number, selected: number, cfg: Options) {
    const stages = visible.map((m) => phase(m, visible, time))
    const key = stages.join(',') + '/' + selected
    if (key === this.previous) return
    this.previous = key
    this.hint.hidden = !visible.length
    this.title.textContent =
      selected < 0
        ? '本次任务'
        : ids[selected] + ' 号参与 ' + visible.filter((m) => m.members.includes(selected)).length + ' 轮'
    this.total.textContent = '共 ' + visible.length + ' 轮'
    // Newest records stay at the top. Keep the open panel and keyboard
    // focus usable while a group moves from braking to release.
    const active = document.activeElement as HTMLElement | null
    const row = active?.closest<HTMLElement>('[data-record]')?.dataset.record
    const who = active?.dataset.person
    const expanded = [...this.list.querySelectorAll('details[open]')].map(
      (el) => el.closest<HTMLElement>('[data-record]')!.dataset.record,
    )
    const scroller = this.list.parentElement!
    const offset = scroller.scrollTop
    const oldHeight = scroller.scrollHeight
    this.list.innerHTML = visible.length
      ? visible
          .map((m, i) => entry(m, i, stages[i], selected, cfg, visible))
          .reverse()
          .join('')
      : `<div class="empty">${icon('group', 28)}<strong>等待首次交会</strong><span>附近个体因潜在冲突组成临时组后，<br>这里会显示成员和协商结果。</span></div>`
    for (const id of expanded)
      this.list.querySelector('[data-record="' + id + '"] details')?.setAttribute('open', '')
    if (row && active?.tagName === 'SUMMARY')
      this.list
        .querySelector<HTMLElement>('[data-record="' + row + '"] summary')
        ?.focus({ preventScroll: true })
    if (row && who)
      this.list
        .querySelector<HTMLButtonElement>('[data-record="' + row + '"] [data-person="' + who + '"]')
        ?.focus({ preventScroll: true })
    if (offset > 1) scroller.scrollTop = offset + scroller.scrollHeight - oldHeight
  }
}
