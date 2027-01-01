import { emblem, fieldMark, fleet, junctions, signal } from './drawings'
import {
  Orbit,
  Layers,
  SlidersHorizontal,
  Plus,
  Minus,
  CircleHelp,
  Maximize,
  Minimize,
  X,
  Play,
  Pause,
  RotateCcw,
  Radio,
  Map,
  EyeOff,
  Camera,
  Route,
  Waypoints,
  Radar,
  Tags,
  ChevronRight,
  ChevronLeft,
  Scan,
  Gauge,
  Users,
  NotebookTabs,
  ArrowRight,
  Network,
} from 'lucide'
import type { IconNode } from 'lucide'
import { modes, ranges, minAgents, maxAgents, specs } from '../simulation/scenes.ts'

const icons = {
  orbit: Orbit,
  layers: Layers,
  settings: SlidersHorizontal,
  less: Minus,
  more: Plus,
  help: CircleHelp,
  maximize: Maximize,
  minimize: Minimize,
  close: X,
  play: Play,
  pause: Pause,
  reset: RotateCcw,
  radio: Radio,
  map: Map,
  hide: EyeOff,
  follow: Camera,
  paths: Route,
  trails: Waypoints,
  range: Radar,
  tags: Tags,
  next: ChevronRight,
  prev: ChevronLeft,
  top: Scan,
  speed: Gauge,
  users: Users,
  history: NotebookTabs,
  arrow: ArrowRight,
  group: Network,
}
export type Icon = keyof typeof icons
export function icon(name: Icon, n = 19) {
  const data: IconNode = icons[name]
  const nodes = data
    .map(
      ([tag, attrs]) =>
        '<' +
        tag +
        ' ' +
        Object.entries(attrs)
          .map(([k, v]) => k + '="' + v + '"')
          .join(' ') +
        '/>',
    )
    .join('')
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="' +
    n +
    '" height="' +
    n +
    '" fill="none" stroke="currentColor" stroke-width="1.82" stroke-linecap="round" stroke-linejoin="round">' +
    nodes +
    '</svg>'
  )
}
function button(action: string, ico: Icon, title: string, cls = '', n = 19) {
  return `<button class="ico ${cls}" type="button" data-action="${action}" data-hint="${title}" aria-label="${title}">${icon(ico, n)}</button>`
}
function block(title: string, content: string, id: Icon, key: string, back = '') {
  return `<section class="sheet" id="${id}" aria-label="${title}" hidden>
   <div class="headline"><div class="chapter">${back}${icon(id, 21)}<h2>${title}</h2></div><kbd>${key}</kbd>${button('dismiss', 'close', '关闭  Esc', 'small', 18)}</div>
   <div class="sheet-body">${content}</div>
 </section>`
}
function layers() {
  const switches: [Icon, string][] = [
    ['tags', '智能体编号'],
    ['trails', '运动尾迹'],
    ['paths', '规划路线与终点'],
    ['range', '所选个体的感知范围'],
    ['map', '小地图'],
  ]
  return block(
    '显示图层',
    `<div class="list">${switches.map(([key, desc]) => `<button data-layer="${key}" role="switch" aria-checked="true">${icon(key, 17)}<span>${desc}</span><i></i></button>`).join('')}</div>
 <h3 id="links-title">通信连线</h3>
 <div class="choices link-options" role="group" aria-labelledby="links-title">
   <button data-links="auto">协商时</button>
   <button data-links="on">始终</button>
   <button data-links="off">关闭</button>
 </div>
 <button data-action="hide" class="row-btn">${icon('hide', 17)}保持界面隐藏<kbd>H</kbd></button>`,
    'layers',
    'L',
  )
}
function settings() {
  const scenes = modes.map((mode, i) => {
    const { name } = specs[mode]
    return `<button data-mode="${mode}" aria-label="${name}" aria-keyshortcuts="${i + 1}">
      <span class="scene-photo"><img alt="" draggable="false" src="/scenes/${mode}.webp"></span>
      <span class="scene-caption">${name}<small>0${i + 1}</small></span>
    </button>`
  })
  const counts = [minAgents, 6, 8, 12, 16, maxAgents].map(
    (n) => `<button data-count="${n}">${fleet(n)}${n}</button>`,
  )
  const radii = ranges.map(
    (r, i) =>
      `<button data-range="${r}" aria-label="${r} 米">${signal(i + 1)}<span>${r}<small>m</small></span></button>`,
  )
  const speeds = [0.5, 1, 1.5, 2, 4].map((rate) => `<button data-rate="${rate}">${rate}×</button>`)
  return block(
    '仿真设置',
    `<div id="settings-form">
  <div class="choices scene-strip" role="group" aria-label="仿真场景">${scenes.join('')}</div>
  <h3 id="encounter-title">交会方式</h3>
  <div class="choices encounter-options" role="group" aria-labelledby="encounter-title">
    <button data-scenario="chain">${junctions(true)}连续交会</button>
    <button data-scenario="single">${junctions(false)}单点交汇</button>
  </div>
  <div class="population">
    <h3 id="count-title">智能体数量</h3>
    <div class="stepper" role="group" aria-labelledby="count-title">
      <button type="button" data-delta="-1" aria-label="减少一个智能体">${icon('less', 16)}</button>
      <output aria-label="当前数量"><b id="agent-count"></b><span id="agent-unit"></span></output>
      <button type="button" data-delta="1" aria-label="增加一个智能体">${icon('more', 16)}</button>
    </div>
  </div>
  <div class="choices fleet-options" role="group" aria-labelledby="count-title">${counts.join('')}</div>
  <div class="parameter-row">
    <h3 id="range-title">感知与通信半径</h3>
    <div class="choices radius-options" role="group" aria-labelledby="range-title">${radii.join('')}</div>
  </div>
  <div class="parameter-row">
    <h3 id="speed-title">仿真速率</h3>
    <div class="choices speed-options" role="group" aria-labelledby="speed-title">${speeds.join('')}</div>
  </div>
  <button class="limits" data-action="limits" aria-controls="limits">
    ${icon('speed', 17)}动力学与运动限制<span id="limits-art"></span>${icon('next', 16)}
  </button>
  <div class="settings-footer">
    <span>除速率外，修改参数将重启仿真</span>
    <button data-action="default" aria-label="恢复默认参数">${icon('reset', 15)}恢复默认</button>
  </div>
  </div>
  <div id="limits" hidden></div>`,
    'settings',
    'S',
    button('back-settings', 'prev', '返回仿真设置  Esc', 'small', 21),
  )
}
function history() {
  return block(
    '交互记录',
    `
 <div class="history-head"><span id="log-title"></span><span id="log-total"></span></div>
 <div id="events" role="list"></div>
 <p class="caption" id="log-hint">圆图显示组队时的直连关系。箭头表示放行顺序。展开计划可查看组内屏障检查，选择编号可查看执行时的读数。</p>`,
    'history',
    'G',
  )
}
function help() {
  const items = [
    ['左键拖动 · 右键拖动', '旋转 · 平移'],
    ['滚轮', '缩放视角'],
    ['单击 · 双击个体', '查看 · 跟随'],
    ['拖动小地图外圈', '调整相机朝向'],
    ['空格', '暂停或继续'],
    ['G', '交互记录'],
    ['S  /  L', '仿真设置 · 图层'],
    ['1  /  2  /  3', '切换场景'],
    ['R  /  V  /  F', '重置 · 俯视 · 跟随'],
    ['[  /  ]', '上一个 · 下一个个体'],
    ['H  /  F11', '隐藏界面 · 全屏'],
    ['Esc', '返回或退出全屏'],
  ]
  return block(
    '操作说明',
    `
 <div class="key-list">${items.map(([a, b], i) => `<div><span>${i < 4 ? a : '<kbd>' + a + '</kbd>'}</span><span>${b}</span></div>`).join('')}</div>
 <h3>连续交会</h3>
 <p class="caption">全部成员同时起步。附近成员减速，停稳后交换状态并重新规划。消息每跳用时 0.05 秒，所有组员确认后按同一时钟放行。连续交会可跟随 01 号观察三处交会。</p>
  <h3>体间屏障</h3>
  <p class="caption">HOCBF 核验一步内的运动。投影 DCBF 用同一方向复核两端位置，约束画面插值。个体面板显示上一步直连邻居中的最小屏障余量，单位为米。预计制动净距见交互记录。</p>
 <p class="caption">静置约 3 秒后界面自动隐去，移动鼠标即可唤回。按 H 保持隐藏，再按 H 恢复。</p>`,
    'help',
    '?',
  )
}
function view(action: string, ico: Icon, name: string, title: string) {
  return `<button data-action="${action}" data-hint="${title}" aria-label="${name}">${icon(ico, 18)}<span>${name}</span></button>`
}

export function markup(native: boolean) {
  return `
 <div id="shade"></div>
 <div id="labels"></div>
 <div id="contact-layer"></div>
 <header>
  <div class="brand">
    <div class="trademark">${emblem}<img src="/mark.svg" alt=""></div>
    <div><h1>多智能体分组运动规划</h1><div class="readout"><i></i><span id="run-state"></span><span id="rate"></span><b></b><span id="scenario"></span></div></div>
  </div>
  <div class="session">
   ${button('play', 'pause', '暂停仿真  空格', '', 17)}
   ${button('reset', 'reset', '重新仿真  R', '', 17)}
  </div>
  <div class="tools">
   <button class="settings-link" data-action="settings" data-hint="仿真设置  S" aria-label="仿真设置">${icon('settings', 19)}<span>仿真设置</span></button>
   ${button('layers', 'layers', '显示图层  L', '', 21)}${button('help', 'help', '操作说明  ?', '', 20)}
   <b></b>${button('fullscreen', 'maximize', '全屏  F11')}
   ${native ? button('quit', 'close', '退出软件', 'quit', 20) : ''}
  </div>
 </header>
 ${layers()}${settings()}${help()}${history()}
 <div class="readings">
   <section id="summary" aria-label="当前场景">
     <div class="eyebrow"><span id="scene-kind"></span><span class="slashes"></span><span id="scene-en"></span></div>
     <div class="scene-title"><h2 id="scene-name"></h2><span id="scene-index"></span></div>
     <div class="status"><span id="activity"></span><b></b><span>已抵达 <strong id="arrivals"></strong></span><b></b><span>${icon('radio', 16)}<strong id="map-range"></strong></span></div>
   </section>
   <section class="agent-card" aria-label="智能体信息" hidden>
     <div class="agent-title">
       <i id="agent-color"></i>
       <strong id="agent-name"></strong>
       <span id="agent-state"></span>
       ${button('prev-agent', 'prev', '上一个  [', 'tiny', 17)}${button('next-agent', 'next', '下一个  ]', 'tiny', 17)}${button('deselect', 'close', '取消选择', 'tiny', 17)}
     </div>
     <div class="telemetry">
      <div id="unit-art"></div>
      <div id="agent-data">
       <div><small>速度</small><span></span></div><div><small>直连邻居</small><span></span></div><div><small>已知任务</small><span></span></div><div><small>参与交互</small><span></span></div>
      </div>
     </div>
     <div id="drive-data" role="group"></div>
     <div id="agent-barrier" title="按上一完整物理步的起点确定直连邻居，显示归一化屏障余量的最小值。"><small></small><span></span><b></b></div>
   </section>
   <button data-action="follow-agent" class="follow-agent"></button>
   <button data-action="history" class="history-link" aria-label="交互记录" data-hint="交互记录  G">
      ${fieldMark}<span>交互记录</span><strong id="meeting-count">0</strong>${icon('next', 16)}
   </button>
 </div>
 <div class="instrument">
    <div class="views" role="group" aria-label="相机视角">
     ${view('home', 'orbit', '全景', '回到全景')}${view('top', 'top', '俯视', '俯视  V')}${view('follow', 'follow', '跟随', '跟随选中个体  F')}
    </div>
    <div id="radar">
      <canvas width="512" height="512" aria-label="小地图，单击箭头选择智能体，拖动外圈调整相机朝向"></canvas>
      <svg viewBox="-125 -125 250 250" aria-hidden="true" class="cam-notch" fill="none" stroke="currentColor"><path d="M-119 19.1A120.5 120.5 0 0 1 -119 -19.1" stroke-width="2.4"/><path d="M-121 -4L-114 0L-121 4Z" fill="currentColor"/></svg>
    </div>
 </div>
 <div id="notification" role="status" hidden></div>
 <div id="wait" role="status" hidden><div><img src="/mark.svg" alt="">正在构建场景</div></div>`
}
