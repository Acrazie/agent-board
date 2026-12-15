import type { FlowAgent, FlowExchange, FlowParty, FlowStatus } from '../types'

export const MAIN = 'main'

export const STATUS_TEXT: Record<FlowStatus, string> = { running: 'en cours', done: 'terminé', failed: 'échec', stopped: 'arrêté' }

export const clockTime = (ms: number, offsetMinutes: number) => new Date(ms - offsetMinutes * 60_000).toISOString().slice(11, 19)
export const localTime = (ms: number) => clockTime(ms, new Date(ms).getTimezoneOffset())

export const elapsed = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m} min ${String(s % 60).padStart(2, '0')}` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

export const cut = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const withoutRef = (to: string) => to.replace(/\s*\[[^\]]*\]$/, '')

export const partyOf = (list: readonly FlowAgent[], to: string): FlowParty => {
  const name = withoutRef(to)
  return list.find(agent => agent.id === name)?.id ?? [...list].reverse().find(agent => agent.name === name)?.id ?? to
}

export const partyLabel = (list: readonly FlowAgent[], party: FlowParty) => {
  if (party === MAIN) return 'principal'
  const agent = list.find(one => one.id === party)
  if (!agent) return party
  return agent.name ?? (agent.description ? `${agent.type} · ${cut(agent.description, 32)}` : agent.type)
}

export const toolCount = (n: number) => `${n} outil${n > 1 ? 's' : ''}`

export type Link = { a: FlowParty; b: FlowParty; toB: FlowExchange[]; toA: FlowExchange[] }

export const linksOf = (exchanges: readonly FlowExchange[]): Link[] => {
  const links = new Map<string, Link>()
  for (const item of exchanges) {
    if (item.kind !== 'message' || item.from === item.to) continue
    const [a, b] = item.from < item.to ? [item.from, item.to] : [item.to, item.from]
    const key = `${a}\u0000${b}`
    const link = links.get(key) ?? { a, b, toB: [], toA: [] }
    if (item.from === a) link.toB.push(item)
    else link.toA.push(item)
    links.set(key, link)
  }
  return [...links.values()]
}

export type TreeNode = { id: FlowParty; agent?: FlowAgent; children: TreeNode[] }

export const treeOf = (agents: readonly FlowAgent[]): TreeNode => {
  const nodes = new Map<string, TreeNode>(agents.map(agent => [agent.id, { id: agent.id, agent, children: [] }]))
  const root: TreeNode = { id: MAIN, children: [] }
  for (const agent of [...agents].sort((a, b) => a.startedAt - b.startedAt)) {
    const parent = (agent.parentId !== undefined && agent.parentId !== agent.id && nodes.get(agent.parentId)) || root
    parent.children.push(nodes.get(agent.id)!)
  }
  return root
}
