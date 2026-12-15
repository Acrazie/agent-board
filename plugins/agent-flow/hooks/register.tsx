import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { FlowAgent, FlowExchange, FlowStatus } from '../types'
import { MAIN, cut, elapsed, localTime, partyLabel, partyOf, toolCount } from './format'
import { graphSvg } from './svg'
import { messageLines, treeLines } from './text'

const PANE = 'agent-flow'
const TITLE = 'Agents'
const AGENT_CAP = 100
const EXCHANGE_CAP = 200
const TEXT_CAP = 600
const RECENT_TOOLS = 6
const TICK_MS = 1000
const RECENT_EXCHANGES = 5
const CODE_CELL_PX = 7
const MAX_ZOOM = 1.25
const EXCHANGE_TEXT = 160
const KIND_TEXT: Record<FlowExchange['kind'], string> = { spawn: 'lancement', message: 'message', report: 'rapport' }

const agents = atom({ plugin: 'agent-flow', key: 'agents' } as const, [] as FlowAgent[])
const exchanges = atom({ plugin: 'agent-flow', key: 'exchanges' } as const, [] as FlowExchange[])
const now = atom({ plugin: 'agent-flow', key: 'now' } as const, 0)
const isRecentOpen = atom({ plugin: 'agent-flow', key: 'isRecentOpen' } as const, false)

const chevronSvg = (path: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="${path}" fill="none" stroke="#8E8E93" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`
const CHEVRON_RIGHT = chevronSvg('M6 4l4 4-4 4')
const CHEVRON_DOWN = chevronSvg('M4 6l4 4 4-4')

const STATUS_BY_REASON: Record<string, FlowStatus> = { answer: 'done', aborted: 'stopped', refusal: 'failed', error: 'failed' }

const freshAgent = (id: string, at: number): FlowAgent => ({
  id,
  type: 'agent',
  description: '',
  isBackground: false,
  status: 'running',
  startedAt: at,
  toolCalls: 0,
  recentTools: [],
})

const withStatus = (agent: FlowAgent, status: FlowStatus, at: number): FlowAgent => {
  const { endedAt: _ended, ...rest } = agent
  return status === 'running' ? { ...rest, status } : { ...rest, status, endedAt: at }
}

const changeAgent = async ($: EngineInterface, id: string, change: (agent: FlowAgent) => FlowAgent) => {
  const at = await $.clock.now()
  await update($, agents, list => {
    const found = list.find(agent => agent.id === id)
    if (found) return list.map(agent => (agent.id === id ? change(agent) : agent))
    return [...list, change(freshAgent(id, at))].slice(-AGENT_CAP)
  })
}

const addExchange = async ($: EngineInterface, exchange: Omit<FlowExchange, 'id' | 'at'>) => {
  const at = await $.clock.now()
  const entry: FlowExchange = { ...exchange, id: `${at}-${Math.random().toString(36).slice(2, 8)}`, at, text: cut(exchange.text, TEXT_CAP) }
  await update($, exchanges, list => [...list, entry].slice(-EXCHANGE_CAP))
}

let isTickOn = false
let hasOpened = false

const armTick = ($: EngineInterface) => {
  if (isTickOn) return
  isTickOn = true
  $.clock.every(TICK_MS, async () => {
    if (!(await read($, agents)).some(agent => agent.status === 'running')) return
    const at = await $.clock.now()
    await update($, now, () => at)
  })
}

const openPane = ($: EngineInterface) => $.ui.open({ id: PANE, title: TITLE })

export const register: Register = on => {
  isTickOn = false

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'agent-flow', description: 'Ouvre le graphe des agents et de leurs échanges, en direct' })
    if ((await read($, agents)).some(agent => agent.status === 'running')) armTick($)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      await update($, agents, () => [])
      await update($, exchanges, () => [])
    }
    return next(e)
  })

  on('command.run', { command: 'agent-flow' }, async $ => {
    hasOpened = true
    const { isPlaced } = await openPane($)
    armTick($)
    return { text: isPlaced ? 'Panneau des agents ouvert.' : 'Aucune surface ne peut afficher le panneau des agents.' }
  })

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    if (started.deny !== undefined || started.agentId === undefined) return started
    const id = started.agentId
    const isResume = e.resume !== undefined
    const at = await $.clock.now()
    await changeAgent($, id, agent => ({
      ...(isResume ? withStatus(agent, 'running', at) : agent),
      ...(!isResume && e.parentAgentId !== undefined ? { parentId: e.parentAgentId } : {}),
      ...(e.name !== undefined ? { name: e.name } : {}),
      type: e.subagentType,
      description: e.description,
      model: started.model,
      isBackground: e.background,
    }))
    await addExchange($, { kind: 'spawn', from: e.parentAgentId ?? MAIN, to: id, text: isResume ? `(reprise) ${e.prompt}` : e.prompt })
    armTick($)
    if (!hasOpened) {
      hasOpened = true
      const { isPlaced } = await openPane($)
      if (!isPlaced) $.ui.toast('agent-flow : /agent-flow pour afficher le panneau des agents')
    }
    return started
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) {
      const at = await $.clock.now()
      await changeAgent($, e.agentId, agent => (agent.status === 'running' ? agent : withStatus(agent, 'running', at)))
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) {
      const at = await $.clock.now()
      const status = STATUS_BY_REASON[e.reason] ?? 'done'
      await changeAgent($, e.agentId, agent => withStatus(agent, status, at))
    }
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    if (e.agentId !== undefined) {
      const tool = String(e.tool)
      await changeAgent($, e.agentId, agent => ({
        ...agent,
        toolCalls: agent.toolCalls + 1,
        recentTools: [...agent.recentTools, tool].slice(-RECENT_TOOLS),
      }))
    }
    return next(e)
  })

  on('session.send', async ($, e, next) => {
    const sent = await next(e)
    if (sent.isDelivered) {
      await addExchange($, { kind: 'message', from: e.agentId ?? MAIN, to: partyOf(await read($, agents), e.to), text: e.text })
    }
    return sent
  })

  on('agent.report', async ($, e, next) => {
    const report = await next(e)
    await addExchange($, { kind: 'report', from: e.agentId, to: e.parentAgentId ?? MAIN, text: e.text, status: e.status })
    return report
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const elements = $.ui.resolve(e)
    const { Box, Text, Button } = elements
    const Svg = e.surface !== 'terminal' && 'Svg' in elements ? elements.Svg : undefined

    const list = await read($, agents)
    const feed = await read($, exchanges)
    await read($, now)
    const at = await $.clock.now()
    const running = list.filter(agent => agent.status === 'running').length
    const sends = feed.filter(item => item.kind === 'message').length
    const active = list.filter(agent => agent.status === 'running')
    const recent = feed.filter(item => item.kind !== 'spawn').slice(-RECENT_EXCHANGES).reverse()
    const isOpen = await read($, isRecentOpen)

    const top = (
      <Box key="top" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap="sm" width="100%">
        <Text bold>
          {list.length} sous-agent{list.length > 1 ? 's' : ''}
        </Text>
        <Text dimColor>
          {running > 0 ? `${running} en cours` : 'au repos'} · {sends} message{sends > 1 ? 's' : ''}
        </Text>
      </Box>
    )

    if (list.length === 0) {
      return (
        <Box flexDirection="column" gap="lg">
          {top}
          <Text dimColor>Aucun sous-agent pour l'instant : chacun apparaîtra ici dès son lancement, relié à celui qui l'a lancé.</Text>
        </Box>
      )
    }

    if (Svg) {
      const drawing = graphSvg(list, feed, at)
      const shownWidth = Math.round(Math.min(e.props.bodyColumns * CODE_CELL_PX, drawing.width * MAX_ZOOM))
      return (
        <Box flexDirection="column" alignItems="stretch" width="100%" gap="lg">
          {top}
          <Box key="graph" width="100%" overflow="hidden">
            <Svg source={drawing.source} alt={drawing.alt} isInteractive width={shownWidth} height={Math.round((shownWidth * drawing.height) / drawing.width)} />
          </Box>
          <Box key="legend" flexDirection="row" flexWrap="wrap" columnGap="sm">
            <Text color="yellow">┄ lancé, en cours</Text>
            <Text color="green">─ rapport rendu</Text>
            <Text color="red">─ échec</Text>
            <Text color="blue">─ messages</Text>
          </Box>
          {active.length > 0 && (
            <Box key="active" flexDirection="column" alignItems="stretch" width="100%">
              {active.map(agent => (
                <Text key={`active:${agent.id}`} dimColor wrap="truncate-end">
                  {agent.name ?? agent.type} · {elapsed(at - agent.startedAt)} · {toolCount(agent.toolCalls)}
                  {agent.recentTools.length > 0 ? ` · ${agent.recentTools[agent.recentTools.length - 1]}` : ''}
                </Text>
              ))}
            </Box>
          )}
          {recent.length > 0 && (
            <Box key="recent" flexDirection="column" alignItems="stretch" width="100%" gap="md">
              <Box key="line:recent" flexDirection="row" alignItems="center" columnGap="xs" width="100%">
                <Svg source={isOpen ? CHEVRON_DOWN : CHEVRON_RIGHT} alt={isOpen ? 'déplié' : 'replié'} width={14} height={14} />
                <Button key="head:recent" plain dimColor onPress={() => void update($, isRecentOpen, open => !open).catch(() => undefined)}>
                  Derniers échanges
                </Button>
                <Text dimColor>{recent.length}</Text>
              </Box>
              {isOpen &&
                recent.map(item => (
                  <Box key={`x:${item.id}`} flexDirection="column" alignItems="stretch" width="100%" paddingLeft={2}>
                    <Text dimColor>
                      {partyLabel(list, item.from)} → {partyLabel(list, item.to)} · {KIND_TEXT[item.kind]} · {localTime(item.at)}
                    </Text>
                    <Text>{cut(item.text, EXCHANGE_TEXT) || '(vide)'}</Text>
                  </Box>
                ))}
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" alignItems="stretch" width="100%" gap="lg">
        {top}
        <Box flexDirection="column" alignItems="stretch" width="100%">
          {[...treeLines(list, at), ...messageLines(list, feed)].map(line =>
            line.status === 'running' ? (
              <Text key={line.key} color="yellow" wrap="truncate-end">
                {line.text}
              </Text>
            ) : line.status === 'failed' ? (
              <Text key={line.key} color="red" wrap="truncate-end">
                {line.text}
              </Text>
            ) : (
              <Text key={line.key} wrap="truncate-end">
                {line.text}
              </Text>
            ),
          )}
        </Box>
      </Box>
    )
  })
}
