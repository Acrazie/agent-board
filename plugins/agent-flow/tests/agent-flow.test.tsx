import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine, Mounted } from 'claude-code/testing'

import { clockTime, elapsed, linksOf, partyLabel, partyOf, treeOf, xml } from '../hooks/format'
import { graphSvg } from '../hooks/svg'
import type { FlowAgent, FlowExchange } from '../types'

const PANE = {
  plugin: 'agent-flow',
  component: 'Pane',
  requestId: 'agent-flow',
  props: {
    title: 'Agents',
    isFocused: false,
    bodyColumns: 120,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

const SPAWN = {
  tool_use_id: 'toolu_1',
  provider: { plugin: 'engine', tier: 'core' },
  parentModel: 'claude-opus-5-5',
  background: false,
  fork: false,
} as const

const IDS: Record<string, string> = { 'Find auth code': 'a1', 'Check tests': 'b1', 'Plan the fix': 'c1' }

const engine = (on: On) => {
  on('command.register', () => ({ value: { command: 'agent-flow' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.spawn', (_$, e) => ({ model: 'claude-haiku-5-5', agentId: e.resume?.agentId ?? IDS[e.description] ?? 'x1' }))
  on('tool.call', () => ({ result: {} }))
  on('session.send', () => ({ isDelivered: true }))
  on('agent.report', (_$, e) => ({ text: e.text }))
  on('turn.complete', (_$, e) => ({ text: e.answer }))
}

type Pane = Mounted<'terminal' | 'desktop', 'Pane'>

const drawing = async (ui: Pane) => String((await ui.find({ type: 'Svg' }))?.props.source ?? '')

const texts = async (ui: Pane) => (await ui.findAll({ type: 'Text' })).map(found => found.text)

const play = async ($: Engine) => {
  await $.agent.spawn({ ...SPAWN, prompt: 'Find the auth middleware', description: 'Find auth code', subagentType: 'Explore' })
  await $.tool.call({ tool: 'Grep', pattern: 'auth', agentId: 'a1' })
  await $.agent.spawn({ ...SPAWN, prompt: 'Check the tests', description: 'Check tests', subagentType: 'general-purpose', parentAgentId: 'a1', name: 'scout' })
  await $.agent.spawn({ ...SPAWN, prompt: 'Plan the fix', description: 'Plan the fix', subagentType: 'Plan', name: 'planner' })
  await $.session.send({ to: 'planner', text: 'Auth lives in middleware/auth.ts', agentId: 'b1', origin: { kind: 'model' } })
  await $.session.send({ to: 'scout', text: 'Thanks, which line?', agentId: 'c1', origin: { kind: 'model' } })
}

test('the graph draws the spawn tree and a link for the messages between two subagents', async ($, on) => {
  mock.clock(on)
  engine(on)
  await play($)

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const svg = await drawing(desktop)
  const svgProps = (await desktop.find({ type: 'Svg' }))?.props
  expect(Number(svgProps?.width)).toBeGreaterThan(500)
  expect(Number(svgProps?.height)).toBeGreaterThan(300)
  expect(svg).toContain('principal')
  expect(svg.match(/class="u"/g)?.length).toBe(4)
  expect(svg).toContain('✉ 2')
  expect(svg).toContain('marker-end="url(#m-msg)" marker-start="url(#m-msg)"')
  expect(svg).toContain('Auth lives in middleware/auth.ts')
  expect(svg).toContain('lancé à')
  expect(svg).toContain('Find the auth middleware')
  expect(await desktop.find({ type: 'Text', text: /^3 sous-agents$/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /3 en cours · 2 messages/ })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: /^planner → scout · message · / })).toBeUndefined()
  await desktop.press({ key: 'head:recent' })
  expect(await desktop.find({ type: 'Text', text: /^planner → scout · message · / })).toBeDefined()
  expect(await desktop.find({ type: 'Text', text: 'Thanks, which line?' })).toBeDefined()
  await desktop.unmount()

  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const lines = await texts(terminal)
  expect(lines).toContain('principal')
  expect(lines.some(line => /^├─ Explore · Find auth code — en cours · 1 outil/.test(line))).toBe(true)
  expect(lines.some(line => /^│  └─ scout · Check tests — en cours/.test(line))).toBe(true)
  expect(lines.some(line => /^└─ planner · Plan the fix/.test(line))).toBe(true)
  expect(lines.some(line => /^✉ scout ⇄ planner : 2 messages · dernier « Thanks, which line\? »/.test(line))).toBe(true)
  await terminal.unmount()
})

test('a report turns its spawn link into a reply arrow and shows what it said', async ($, on) => {
  mock.clock(on)
  engine(on)
  await play($)
  await $.agent.report({ agentId: 'b1', parentAgentId: 'a1', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: 'All green' })
  await $.turn.complete({ answer: 'All green', durationMs: 1000, isAborted: false, turnId: 't1', agentId: 'b1', reason: 'answer' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const svg = await drawing(ui)
  expect(svg).toContain('marker-start="url(#m-done)"')
  expect(svg).toContain('All green')
  expect(svg.match(/stroke="#34C759" stroke-width="3"/g)?.length).toBeGreaterThanOrEqual(2)
  await ui.unmount()
})

test('a child heard before its spawn is written keeps what it did', async ($, on) => {
  mock.clock(on)
  engine(on)
  await $.tool.call({ tool: 'Read', file_path: '/x', agentId: 'a1' })
  await $.agent.spawn({ ...SPAWN, prompt: 'Find the auth middleware', description: 'Find auth code', subagentType: 'Explore' })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await texts(ui)).some(line => /^└─ Explore · Find auth code — en cours · 1 outil/.test(line))).toBe(true)
  await ui.unmount()
})

test('a child that ended before its spawn is written stays ended', async ($, on) => {
  mock.clock(on)
  engine(on)
  await $.turn.complete({ answer: 'done', durationMs: 10, isAborted: false, turnId: 't1', agentId: 'a1', reason: 'answer' })
  await $.agent.spawn({ ...SPAWN, prompt: 'Find the auth middleware', description: 'Find auth code', subagentType: 'Explore' })

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const lines = await texts(ui)
  expect(lines.some(line => /^└─ Explore · Find auth code — terminé/.test(line))).toBe(true)
  expect(lines.some(line => /^au repos/.test(line))).toBe(true)
  await ui.unmount()
})

test('an agent woken by another agent stays under the one that spawned it', async ($, on) => {
  mock.clock(on)
  engine(on)
  await play($)
  await $.agent.spawn({ ...SPAWN, prompt: 'Auth lives in middleware/auth.ts', description: 'Plan the fix', subagentType: 'Plan', parentAgentId: 'b1', resume: { agentId: 'c1' } })

  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const lines = await texts(terminal)
  expect(lines.some(line => /^└─ planner\b/.test(line))).toBe(true)
})

test('the empty pane says what will appear', async ($, on) => {
  mock.clock(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Aucun sous-agent pour l'instant/ })).toBeDefined()
  await ui.unmount()
})

const agent = (id: string, more: Partial<FlowAgent> = {}): FlowAgent => ({
  id,
  type: 'Explore',
  description: 'Find auth code',
  isBackground: false,
  status: 'running',
  startedAt: 0,
  toolCalls: 0,
  recentTools: [],
  ...more,
})

test('helpers', () => {
  const list = [agent('a1'), agent('b1', { name: 'scout', type: 'general-purpose', parentId: 'a1', startedAt: 1 })]
  expect(partyOf(list, 'scout')).toBe('b1')
  expect(partyOf(list, 'a1')).toBe('a1')
  expect(partyOf(list, 'local_123')).toBe('local_123')
  expect(partyOf(list, 'scout [be91cd]')).toBe('b1')
  expect(partyLabel(list, 'main')).toBe('principal')
  expect(partyLabel(list, 'a1')).toBe('Explore · Find auth code')
  expect(elapsed(75_000)).toBe('1 min 15')
  expect(clockTime(Date.UTC(2026, 11, 15, 10, 5, 9), -60)).toBe('11:05:09')
  expect(xml('<a & "b">')).toBe('&lt;a &amp; &quot;b&quot;&gt;')
  expect(treeOf([agent('a1', { parentId: 'a1' })]).children.map(node => node.id)).toEqual(['a1'])
})

test('a swarm grows the drawing downward, never wider than one agent', () => {
  const widthOf = (source: string) => Number(/width="(\d+)"/.exec(source)?.[1])
  const one = graphSvg([agent('a1')], [], 0).source
  const swarm = Array.from({ length: 8 }, (_, i) => agent(`s${i}`, { startedAt: i }))
  const wide = graphSvg(swarm, [], 0).source
  expect(widthOf(wide)).toBe(widthOf(one))
  expect(wide.match(/class="u"/g)?.length).toBe(9)
})

test('the drawings escape what agents write and stay within the Svg limit', () => {
  const list = Array.from({ length: 100 }, (_, i) => agent(`a${i}`, { description: `<script>${'x'.repeat(500)}`, startedAt: i, ...(i > 0 ? { parentId: `a${i - 1}` } : {}) }))
  const feed: FlowExchange[] = Array.from({ length: 200 }, (_, i) => ({
    id: `e${i}`,
    at: i,
    kind: 'message',
    from: `a${i % 100}`,
    to: `a${(i * 7) % 100}`,
    text: `<b>${'y'.repeat(600)}`,
  }))
  for (const drawn of [graphSvg(list, feed, 0)]) {
    expect(drawn.source).not.toContain('<script>')
    expect(drawn.source).not.toContain('<b>')
    expect(drawn.source.length).toBeLessThan(131_072)
  }
  expect(linksOf(feed).length).toBeGreaterThan(0)
})
