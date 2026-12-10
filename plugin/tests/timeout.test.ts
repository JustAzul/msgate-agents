import { expect, test } from 'claude-code/testing'
import { START, TYPES, present, world } from './kit'

const byType = (w: any) => Object.fromEntries(w.backCalls.map((c: any) => [c.type, c]))

test('with an engine from 1.8.0 a time limit in minutes reaches every type as whole seconds', { options: { agent_timeout_minutes: '30' } }, async ($, on) => {
  const w = world(on, present('1.8.0'))
  await $.session.start(START)

  const calls = byType(w)
  for (const name of TYPES) expect(calls[name].timeout).toBe(1800)
})

const CATALOG = { provider: 'codex', models: ['gpt-6.2-sol', 'gpt-6.2-astra'].map((id) => ({ id, name: id, visibility: 'list' })) }

test('a model variant carries the time limit, and the hidden run type, which starts no run, never does', { options: { agent_timeout_minutes: '30' } }, async ($, on) => {
  const w = world(on, present('1.8.0'))
  w.catalog = async () => CATALOG
  await $.session.start(START)

  const calls = byType(w)
  expect(calls['second-opinion-gpt-6-2-astra'].timeout).toBe(1800)
  expect(calls['adhoc-gpt-6-2-sol'].timeout).toBe(1800)
  expect(calls['run']).toEqual({ type: 'run', command: 'follow', promptMode: 'run-id', stepped: true })
})

test('with the fallback switched off the time limit still reaches every type', { options: { agent_timeout_minutes: '30', fallback_enabled: false } }, async ($, on) => {
  const w = world(on, present('1.8.0'))
  await $.session.start(START)

  const calls = byType(w)
  for (const name of TYPES) expect(calls[name].timeout).toBe(1800)
})

test('with no time limit set no type names one, so MSGATE_AGENT_TIMEOUT or the engine default applies', async ($, on) => {
  const w = world(on, present('1.8.0'))
  await $.session.start(START)

  expect(w.backCalls).toHaveLength(7)
  for (const call of w.backCalls) expect('timeout' in call).toBe(false)
  expect(w.toasts).toEqual([])
})

const ACCEPTED: [string, string, number][] = [
  ['the largest, a day', '1440', 86400],
  ['the smallest, a minute', '1', 60],
]

for (const [label, value, seconds] of ACCEPTED) {
  test('a time limit of ' + label + ' is accepted', { options: { agent_timeout_minutes: value } }, async ($, on) => {
    const w = world(on, present('1.8.0'))
    await $.session.start(START)

    expect(w.toasts).toEqual([])
    expect(byType(w)['second-opinion'].timeout).toBe(seconds)
  })
}

test('an engine before 1.8.0 gets no time limit, the types run as they did, and one debug line says the setting needs 1.8.0', { options: { agent_timeout_minutes: '30' } }, async ($, on) => {
  const w = world(on, present('1.7.1'))
  await $.session.start(START)

  const typed = w.backCalls.filter((c: any) => c.type !== 'run')
  expect(typed).toHaveLength(6)
  for (const call of typed) expect('timeout' in call).toBe(false)
  expect(w.toasts).toEqual([])
  const notes = w.debugLogs.filter((line) => line.includes('agent_timeout_minutes'))
  expect(notes).toHaveLength(1)
  expect(notes[0]).toContain('1.8.0')
})

const loadDispatch =($: any) => $.skill.prompt({ skill: 'msgate-agents:dispatch', text: 'Dispatch' })
const offer = ($: any, agent: string) => $.agent.offer({ agent, description: '', source: 'plugin', provider: { plugin: 'msgate-agents', tier: 'user' } } as any)

// The host refuses a value of another type before the module loads, so only text reaches it.
const BAD_LIMITS: [string, string][] = [
  ['zero', '0'],
  ['a negative number', '-5'],
  ['a fraction', '1.5'],
  ['a unit', '45m'],
  ['surrounding space', ' 30'],
  ['more than a day', '1441'],
  ['leading zeros', '030'],
]

for (const [label, value] of BAD_LIMITS) {
  test('a time limit of ' + label + ' is refused with one toast naming it, and no type is backed or offered', { options: { agent_timeout_minutes: value } }, async ($, on) => {
    const w = world(on, present('1.8.0'))
    await $.session.start(START)
    await loadDispatch($)

    expect(w.toasts).toHaveLength(1)
    expect(w.toasts[0]).toContain('agent_timeout_minutes')
    expect(w.toasts[0]).toContain(JSON.stringify(value))
    expect(w.backCalls.filter((c: any) => c.type !== 'run')).toEqual([])
    for (const name of TYPES) expect(await offer($, 'msgate-agents:' + name)).toEqual({ isOffered: false })
  })
}
