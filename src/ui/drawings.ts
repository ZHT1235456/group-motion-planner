import type { Mode } from '../simulation/scenes.ts'

// Elevations redrawn for small sizes, with a common datum under each hull.
const wheel = (x: number) => `<g transform="translate(${x} 63)">
<circle r="13.5" fill="var(--vehicle-fill, #152131)"/><circle r="9.2"/><circle r="2.8" fill="currentColor"/>
${Array.from({ length: 6 }, (_, i) => `<path transform="rotate(${60 * i})" d="M0-3L2-8"/>`).join('')}
</g>`
const road = `<path d="M17 64L11 60V51L14 47V34L22 31L48 18Q60 14 95 16L114 17Q119 18 124 22L150 39L181 44L188 51V60L183 64H171Q169 47 155 47Q139 47 138 64H64Q62 47 48 47Q33 47 31 64Z" fill="var(--vehicle-fill, #1b2839)" fill-opacity=".52"/>
<path d="M24 35L53 20H81V37ZM86 20L113 21L139 39L86 37ZM15 47H32M12 55H27M68 55H135M63 63H138M79 39V58M120 40V59M60 30V37M97 41H106M67 41H73M132 33l-3 5l9 2M174 50H186M180 57H188M70 16V12H83V16M73 12V8H80V12"/>
<path d="M21 42L140 46L178 48M60 59H137" stroke="var(--unit)" stroke-width="2.6"/>
<path d="M16 34L29 32M12 38V45H19L16 38Z" stroke-width="2.7"/>
${wheel(48)}${wheel(155)}`
const sea = `<path d="M15 52L72 51L97 48L190 38L186 47L157 73Q152 76 146 76H31L21 66Z" fill="var(--vehicle-fill, #1b2839)" fill-opacity=".56"/>
<path d="M18 58L94 56L184 46M42 51V35H51V25H111L126 45H134V48M41 25H115L117 21H45ZM53 28V43H69V28ZM73 28V43H89V28ZM93 28V43H118L107 28ZM61 21V17H90V21M77 16V8H71V5H87V8H80V16M56 18L52 6M95 21L100 11M21 51V41H44M136 44V36L183 28V39M160 33V41M15 57H6V69L15 76L18 65Z"/>
<path d="M26 64Q105 65 179 51" stroke="var(--unit)" stroke-width="4"/>
<circle cx="80" cy="53" r="7" fill="var(--vehicle-fill, #1b2839)"/><circle cx="80" cy="53" r="3.6"/>
<path d="M40 75L25 75M15 78H139M158 76H177M180 73H195M4 76H12" opacity=".7"/>`
const motor = (left: boolean) => `<g transform="translate(${left ? 37 : 163} 21)">
 <path d="M-31 0Q-29 -4 -7 -2H27L31 0L8 2H-30ZM-9 6H9L8 21L4 24H-5L-8 21ZM-5 2H5V6H-5Z"/>
 <path d="M-3 -2V-7H3V-2M-8 13H8" stroke-width="2.4"/>
 <path d="M-8 18H8" stroke="var(--unit)" stroke-width="3"/>
 </g>`
const forest = `${motor(true)}${motor(false)}
<path d="M69 37L74 29L85 25H115L126 29L131 37L122 51L114 54H86L78 51Z" fill="var(--vehicle-fill, #1b2839)"/>
<path d="M70 37L45 31V36L74 43M130 37L155 31V36L126 43M88 55V62H112V55M82 48L74 74H62M118 48L126 74H138M91 25L93 19H107L109 25M77 34H123M75 38L82 45H118L125 38"/>
<circle cx="100" cy="64" r="9" fill="var(--vehicle-fill, #1b2839)"/><circle cx="100" cy="64" r="5"/><path d="M84 38H116M95 29H105" stroke="var(--unit)" stroke-width="3"/>
<circle cx="84" cy="41" r="1.6"/><circle cx="116" cy="41" r="1.6"/>`

export function elevation(mode: Mode) {
  return `<svg viewBox="0 0 200 88" aria-hidden="true" stroke="currentColor" fill="none" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">
 <g opacity=".4" stroke-width=".8"><path d="M3 82H197M6 78V86M194 78V86M100 3V82" stroke-dasharray="2 4"/><path d="M3 85L9 79M191 85L197 79M95 9H105"/></g>
 ${{ road, sea, forest }[mode]}</svg>`
}

// A line crossing several routes, or several routes meeting at a single point.
export function junctions(chain: boolean) {
  const paths = chain
    ? 'M2 15H58 M5 3C14 4 14 26 23 27 M21 3C30 4 30 26 39 27 M37 3C46 4 46 26 55 27'
    : 'M2 15H58 M10 3C24 3 36 27 50 27 M10 27C24 27 36 3 50 3'
  const nodes = (chain ? [14, 30, 46] : [30]).map((x) => `<circle cx="${x}" cy="15" r="3.5"/>`).join('')
  return `<svg viewBox="0 0 60 30" aria-hidden="true" fill="none">
    <path d="${paths}" stroke="currentColor" stroke-linecap="round"/>
    <g fill="currentColor" stroke="var(--node-edge)" stroke-width="1.4">${nodes}</g></svg>`
}

// Each preset has exactly one dot per agent. The dots are decorative, not controls.
export function fleet(count: number) {
  const cols = count <= 8 ? count / 2 : count === 20 ? 5 : 4
  const rows = Math.ceil(count / cols)
  const points = Array.from({ length: count }, (_, i) => {
    const x = 16 + ((i % cols) - (cols - 1) / 2) * 6
    const y = 12 + (Math.floor(i / cols) - (rows - 1) / 2) * 6
    return `<circle cx="${x}" cy="${y}" r="1.7"/>`
  })
  return `<svg viewBox="0 0 32 24" aria-hidden="true" fill="currentColor">${points.join('')}</svg>`
}

export function signal(level: number) {
  const waves = Array.from({ length: level }, (_, i) => {
    const r = 5 + i * 3.5
    const x = r * 0.75,
      y = r * 0.66
    return `<path d="M${-x} ${-y}a${r} ${r} 0 0 0 0 ${2 * y} M${x} ${-y}a${r} ${r} 0 0 1 0 ${2 * y}"/>`
  })
  return `<svg viewBox="-14 -11 28 22" aria-hidden="true" fill="none">
    <circle r="1.8" fill="currentColor"/><g stroke="currentColor" stroke-width="1.5" stroke-linecap="round">${waves.join('')}</g></svg>`
}

export const emblem = `<svg class="navigator" viewBox="-34 -34 68 68" fill="none" stroke="currentColor" aria-hidden="true">
  <g stroke-width="1"><circle r="29" stroke-opacity=".28"/><circle r="29" stroke-width="2.7" stroke-dasharray=".8 6.21" stroke-opacity=".7"/>
  <path d="M0 -34V-27M0 27V34M-34 0H-27M27 0H34" stroke-width="1.4"/></g>
  <g class="moving-bearing"><path d="M-30 -12A32 32 0 0 1 -9 -31" stroke="var(--accent)" stroke-width="2"/>
  <circle cx="28" cy="15.4" r="2.6" stroke="none" fill="var(--accent)"/></g>
</svg>`

export const fieldMark = `<svg viewBox="0 0 36 24" stroke="currentColor" fill="none" stroke-width="1.4" aria-hidden="true">
<path d="M1 6H7C14 6 11 18 20 18H30M1 18H6C14 18 13 6 20 6H32"/>
<circle cx="2" cy="6" r="1.9" fill="currentColor"/><circle cx="33" cy="6" r="1.9"/><circle cx="33" cy="18" r="1.9" fill="currentColor"/><circle cx="2" cy="18" r="1.9"/>
</svg>`
