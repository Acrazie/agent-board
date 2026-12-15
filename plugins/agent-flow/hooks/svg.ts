import type { FlowAgent, FlowExchange, FlowStatus } from '../types'
import { MAIN, STATUS_TEXT, cut, elapsed, linksOf, localTime, partyLabel, treeOf, xml } from './format'
import type { TreeNode } from './format'

export type Drawing = { source: string; width: number; height: number; alt: string }

const GREY = '#8E8E93'
const FILL = '#8E8E9326'
const MESSAGE = '#0A84FF'
const STATUS_COLOR: Record<FlowStatus, string> = { running: '#FF9F0A', done: '#34C759', failed: '#FF453A', stopped: GREY }
const RECENT_MS = 20_000
const PULSE = '1s'

const STYLE = `<style>
text{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
.t{fill:#1C1C1E}.s{fill:${GREY}}.b{font-weight:600}.u{fill:#FFFFFF}
@media (prefers-color-scheme:dark){.t{fill:#F2F2F7}.u{fill:#1C1C1E}}
</style>`

const MARKERS = `<defs>${[
  ['m-msg', MESSAGE],
  ['m-done', STATUS_COLOR.done],
  ['m-fail', STATUS_COLOR.failed],
  ['m-run', STATUS_COLOR.running],
  ['m-grey', GREY],
]
  .map(
    ([id, color]) =>
      `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${color}"/></marker>`,
  )
  .join('')}</defs>`

const text = (x: number, y: number, value: string, cls: string, size: number, anchor = 'start') =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" text-anchor="${anchor}" class="${cls}">${xml(value)}</text>`

const title = (value: string) => `<title>${xml(value)}</title>`

const runner = (path: string, color: string, isReversed: boolean) =>
  `<circle r="6" fill="${color}"><animateMotion dur="${PULSE}" repeatCount="3" fill="freeze" path="${path}"${isReversed ? ' keyPoints="1;0" keyTimes="0;1" calcMode="linear"' : ''}/></circle>`

const PAD = 16
const INDENT = 40
const CARD_MIN = 400
const CARD_H = 104
const GAP_Y = 24
const RADIUS = 16
const TRUNK = 22
const LANE = 22
const LANES = 8
const PAD_X = 18
const TITLE = 22
const BODY = 18.5
const META = 16.5
const BADGE = 17
const charsIn = (width: number, size: number) => Math.floor(width / (size * 0.56))

type Placed = { node: TreeNode; depth: number; x0: number; y: number }

const placeAll = (root: TreeNode) => {
  const order: { node: TreeNode; depth: number }[] = []
  const visit = (node: TreeNode, depth: number) => {
    order.push({ node, depth })
    node.children.forEach(child => visit(child, depth + 1))
  }
  visit(root, 0)
  const deepest = Math.max(...order.map(one => one.depth))
  const right = PAD + deepest * INDENT + CARD_MIN
  const placed: Placed[] = order.map(({ node, depth }, i) => ({ node, depth, x0: PAD + depth * INDENT, y: PAD + i * (CARD_H + GAP_Y) }))
  return { placed, right, bottom: PAD + order.length * (CARD_H + GAP_Y) - GAP_Y + PAD }
}

const card = (one: Placed, right: number, stroke: string, strokeWidth: number, inner: string) => {
  const width = right - one.x0
  return `<rect x="${one.x0}" y="${one.y}" width="${width}" height="${CARD_H}" rx="${RADIUS}" class="u"/><rect x="${one.x0}" y="${one.y}" width="${width}" height="${CARD_H}" rx="${RADIUS}" fill="${FILL}" stroke="${stroke}" stroke-width="${strokeWidth}">${inner}</rect>`
}

export const GRAPH_AGENTS = 40
export const GRAPH_LINKS = 40

export const graphSvg = (allAgents: readonly FlowAgent[], exchanges: readonly FlowExchange[], now: number): Drawing => {
  const agents = [...allAgents].sort((a, b) => a.startedAt - b.startedAt).slice(-GRAPH_AGENTS)
  const hiddenAgents = allAgents.length - agents.length
  const { placed, right, bottom } = placeAll(treeOf(agents))
  const at = new Map(placed.map(one => [one.node.id, one]))
  const running = agents.filter(agent => agent.status === 'running').length
  const spawnOf = (id: string) => [...exchanges].reverse().find(item => item.kind === 'spawn' && item.to === id)
  const reportOf = (id: string) => [...exchanges].reverse().find(item => item.kind === 'report' && item.from === id)
  const isRecent = (item: FlowExchange | undefined) => item !== undefined && now - item.at < RECENT_MS

  const edges = [...placed]
    .reverse()
    .filter(one => one.node.agent)
    .map(child => {
      const agent = child.node.agent!
      const parent = at.get(agent.parentId !== undefined && at.has(agent.parentId) && agent.parentId !== agent.id ? agent.parentId : MAIN)!
      const trunk = parent.x0 + TRUNK
      const path = `M${trunk} ${parent.y + CARD_H + 2}V${child.y + CARD_H / 2}H${child.x0 - 2}`
      const isRunning = agent.status === 'running'
      const color = STATUS_COLOR[agent.status]
      const spawn = spawnOf(agent.id)
      const report = reportOf(agent.id)
      const back = agent.status === 'failed' ? 'm-fail' : agent.status === 'done' ? 'm-done' : 'm-grey'
      const arrow = report ? ` marker-start="url(#${back})"` : ` marker-end="url(#${isRunning ? 'm-run' : 'm-grey'})"`
      const flow = isRunning ? `<animate attributeName="stroke-dashoffset" from="30" to="0" dur="${PULSE}" repeatCount="indefinite"/>` : ''
      const tip = [
        `${partyLabel(agents, parent.node.id)} → ${partyLabel(agents, agent.id)}`,
        spawn ? `lancé à ${localTime(spawn.at)} : ${cut(spawn.text, 240)}` : '',
        report ? `rapport à ${localTime(report.at)} : ${cut(report.text, 240) || '(vide)'}` : `${STATUS_TEXT[agent.status]}, pas encore de rapport`,
      ]
        .filter(Boolean)
        .join('\n\n')
      return `<g>${title(tip)}<path d="${path}" fill="none" stroke="${color}" stroke-width="3"${isRunning ? ' stroke-dasharray="9 6"' : ''}${arrow}>${flow}</path><path d="${path}" fill="none" stroke="transparent" stroke-width="18"/>${isRecent(spawn) && isRunning ? runner(path, color, false) : ''}${isRecent(report) ? runner(path, color, true) : ''}</g>`
    })
    .join('')

  const cells = placed
    .map(one => {
      const agent = one.node.agent
      const x = one.x0 + PAD_X
      const inner = right - one.x0 - 2 * PAD_X
      if (!agent) {
        return `<g>${card(one, right, GREY, 2, '')}${text(x, one.y + 40, 'principal', 't b', TITLE)}${text(x, one.y + 74, `${agents.length} sous-agent${agents.length > 1 ? 's' : ''} · ${running > 0 ? `${running} en cours` : 'au repos'}`, 's', BODY)}</g>`
      }
      const color = STATUS_COLOR[agent.status]
      const pulse = agent.status === 'running' ? `<animate attributeName="stroke-opacity" values="1;0.35;1" dur="${PULSE}" repeatCount="indefinite"/>` : ''
      const when = agent.status === 'running' ? `depuis ${localTime(agent.startedAt)}` : `${STATUS_TEXT[agent.status]} en ${elapsed((agent.endedAt ?? agent.startedAt) - agent.startedAt)}`
      const kind = [agent.name ? agent.type : '', agent.model ? agent.model.replace(/^claude-/, '') : ''].filter(Boolean).join(' · ')
      const tip = [`${agent.name ?? agent.type} — ${STATUS_TEXT[agent.status]}`, cut(agent.description, 200), kind, agent.isBackground ? 'arrière-plan' : ''].filter(Boolean).join('\n')
      const status = STATUS_TEXT[agent.status]
      const nameRoom = charsIn(inner - status.length * META * 0.56 - 16, TITLE)
      return `<g>${card(one, right, color, 3, pulse)}${title(tip)}${text(x, one.y + 32, cut(agent.name ?? agent.type, Math.max(6, nameRoom)), 't b', TITLE)}<text x="${right - PAD_X}" y="${one.y + 32}" font-size="${META}" text-anchor="end" fill="${color}">${xml(status)}</text>${text(x, one.y + 62, cut(agent.description, charsIn(inner, BODY)), 't', BODY)}${text(x, one.y + 89, cut(`${when}${kind ? ` · ${kind}` : ''}`, charsIn(inner, META)), 's', META)}</g>`
    })
    .join('')

  const links = linksOf(exchanges)
    .filter(link => at.has(link.a) && at.has(link.b))
    .sort((x, y) => Math.max(...[...x.toA, ...x.toB].map(item => item.at)) - Math.max(...[...y.toA, ...y.toB].map(item => item.at)))
    .slice(-GRAPH_LINKS)
  const messages = links.map((link, i) => {
    const ya = at.get(link.a)!.y + CARD_H / 2
    const yb = at.get(link.b)!.y + CARD_H / 2
    const bulge = 46 + (i % LANES) * LANE
    const path = `M${right + 3} ${ya}C${right + bulge} ${ya} ${right + bulge} ${yb} ${right + 3} ${yb}`
    const all = [...link.toB, ...link.toA].sort((a, b) => a.at - b.at)
    const last = all[all.length - 1]!
    const apexX = right + 3 + 0.75 * (bulge - 3)
    const apexY = (ya + yb) / 2
    const count = `✉ ${all.length}`
    const badgeWidth = 22 + count.length * BADGE * 0.6
    const tip = all
      .slice(-3)
      .map(item => `${partyLabel(agents, item.from)} → ${partyLabel(agents, item.to)} · ${localTime(item.at)}\n${cut(item.text, 200)}`)
      .join('\n\n')
    return {
      far: apexX + badgeWidth / 2,
      line: `<g>${title(tip)}<path d="${path}" fill="none" stroke="${MESSAGE}" stroke-width="3"${link.toB.length ? ' marker-end="url(#m-msg)"' : ''}${link.toA.length ? ' marker-start="url(#m-msg)"' : ''}/><path d="${path}" fill="none" stroke="transparent" stroke-width="18"/>${isRecent(last) ? runner(path, MESSAGE, last.from === link.b) : ''}</g>`,
      badge: `<g>${title(tip)}<rect x="${(apexX - badgeWidth / 2).toFixed(1)}" y="${(apexY - 15).toFixed(1)}" width="${badgeWidth.toFixed(1)}" height="30" rx="15" fill="${MESSAGE}"/><text x="${apexX.toFixed(1)}" y="${(apexY + 6).toFixed(1)}" font-size="${BADGE}" text-anchor="middle" fill="#FFFFFF">${xml(count)}</text></g>`,
    }
  })

  const width = Math.ceil(Math.max(right + PAD, ...messages.map(one => one.far + PAD)))
  const hidden = hiddenAgents > 0 ? text(PAD, bottom + 8, `${hiddenAgents} agent${hiddenAgents > 1 ? 's' : ''} plus ancien${hiddenAgents > 1 ? 's' : ''} masqué${hiddenAgents > 1 ? 's' : ''}`, 's', META) : ''
  const height = bottom + (hidden ? 24 : 0)
  const sends = exchanges.filter(item => item.kind === 'message').length
  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${STYLE}${MARKERS}${edges}${messages.map(one => one.line).join('')}${cells}${messages.map(one => one.badge).join('')}${hidden}</svg>`,
    width,
    height,
    alt: `Arbre des agents : principal et ${agents.length} sous-agent${agents.length > 1 ? 's' : ''}, ${running} en cours, ${sends} message${sends > 1 ? 's' : ''} entre eux.`,
  }
}
