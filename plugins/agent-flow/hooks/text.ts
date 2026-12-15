import type { FlowAgent, FlowExchange, FlowStatus } from '../types'
import { STATUS_TEXT, cut, elapsed, linksOf, partyLabel, toolCount, treeOf } from './format'
import type { TreeNode } from './format'

export type TextLine = { key: string; text: string; status?: FlowStatus }

export const treeLines = (agents: readonly FlowAgent[], now: number): TextLine[] => {
  const lines: TextLine[] = [{ key: 'main', text: 'principal' }]
  const visit = (node: TreeNode, lead: string) =>
    node.children.forEach((child, i) => {
      const isLast = i === node.children.length - 1
      const agent = child.agent!
      const name = agent.name ?? agent.type
      lines.push({
        key: agent.id,
        text: `${lead}${isLast ? '└─ ' : '├─ '}${name} · ${cut(agent.description, 40)} — ${STATUS_TEXT[agent.status]} · ${toolCount(agent.toolCalls)} · ${elapsed((agent.endedAt ?? now) - agent.startedAt)}`,
        status: agent.status,
      })
      visit(child, `${lead}${isLast ? '   ' : '│  '}`)
    })
  visit(treeOf(agents), '')
  return lines
}

export const messageLines = (agents: readonly FlowAgent[], exchanges: readonly FlowExchange[]): TextLine[] =>
  linksOf(exchanges).map(link => {
    const all = [...link.toB, ...link.toA].sort((a, b) => a.at - b.at)
    const last = all[all.length - 1]!
    const arrow = link.toB.length > 0 && link.toA.length > 0 ? '⇄' : link.toB.length > 0 ? '→' : '←'
    return {
      key: `${link.a}|${link.b}`,
      text: `✉ ${partyLabel(agents, link.a)} ${arrow} ${partyLabel(agents, link.b)} : ${all.length} message${all.length > 1 ? 's' : ''} · dernier « ${cut(last.text, 60)} »`,
    }
  })
