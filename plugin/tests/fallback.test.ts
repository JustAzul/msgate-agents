import { expect, test } from 'claude-code/testing'
import { START, present, world } from './kit'

const byType = (w: any) => Object.fromEntries(w.backCalls.map((c: any) => [c.type, c]))
const opus = (effort?: string) => ({ provider: 'claude', model: 'claude-opus-5-5', ...(effort === undefined ? {} : { effort }) })

test('with an engine from 1.7.0 and no settings, every type runs on codex with gpt-6.2-sol and falls back to claude-opus-5-5 at its own effort', async ($, on) => {
  const w = world(on, present('1.7.0'))
  await $.session.start(START)

  const calls = byType(w)
  expect(calls['second-opinion']).toEqual({
    type: 'second-opinion', command: 'exec', promptMode: 'free', model: 'gpt-6.2-sol', effort: 'high', sandbox: 'read-only', stepped: true,
    provider: 'codex', fallback: [opus('high')],
  })
  expect(calls['code-review'].provider).toBe('codex')
  expect(calls['code-review'].fallback).toEqual([opus('high')])
  expect(calls['cross-check'].fallback).toEqual([opus('high')])
  expect(calls['expert-persona'].fallback).toEqual([opus('xhigh')])
  expect(calls['delegation'].fallback).toEqual([opus('medium')])
  // adhoc names no model or effort of its own, so each side runs its provider's defaults but the fallback's model.
  expect(calls['adhoc']).toEqual({ type: 'adhoc', command: 'exec', promptMode: 'free', sandbox: 'read-only', stepped: true, provider: 'codex', fallback: [opus()] })
  // The hidden run type follows a run and takes neither.
  expect(calls['run']).toEqual({ type: 'run', command: 'follow', promptMode: 'run-id', stepped: true })
})

const SETTINGS = { primary_model: 'gpt-6.1-sol', fallback_model: 'claude-sonnet-5-5', fallback_effort: 'max' }

test('the settings choose the primary model and the fallback model and effort, for every type', { options: SETTINGS }, async ($, on) => {
  const w = world(on, present('1.7.0'))
  await $.session.start(START)

  const calls = byType(w)
  const sonnetMax = { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'max' }
  for (const name of ['second-opinion', 'code-review', 'cross-check', 'expert-persona', 'delegation']) {
    expect(calls[name].model).toBe('gpt-6.1-sol')
    expect(calls[name].fallback).toEqual([sonnetMax])
  }
  expect(calls['adhoc'].model).toBeUndefined()
  expect(calls['adhoc'].fallback).toEqual([sonnetMax])
})

test('with the fallback switched off every type names its provider and no chain', { options: { fallback_enabled: false } }, async ($, on) => {
  const w = world(on, present('1.7.0'))
  await $.session.start(START)

  const typed = w.backCalls.filter((c: any) => c.type !== 'run')
  expect(typed).toHaveLength(6)
  for (const call of typed) {
    expect(call.provider).toBe('codex')
    expect('fallback' in call).toBe(false)
  }
})

test('an engine before 1.7.0 gets neither provider nor chain, and the types run as they did', async ($, on) => {
  const w = world(on, present('1.6.9'))
  await $.session.start(START)

  expect(byType(w)['second-opinion']).toEqual({ type: 'second-opinion', command: 'exec', promptMode: 'free', model: 'gpt-6.2-sol', effort: 'high', sandbox: 'read-only', stepped: true })
  for (const call of w.backCalls) {
    expect('provider' in call).toBe(false)
    expect('fallback' in call).toBe(false)
  }
})

test('claude as the primary provider runs every type on it, names Claude in each description and asks for no codex catalog', { options: { primary_provider: 'claude', primary_model: 'claude-opus-5-5', fallback_provider: 'codex', fallback_model: 'gpt-6.2-sol' } }, async ($, on) => {
  const w = world(on, present('1.7.0'))
  await $.session.start(START)

  const calls = byType(w)
  expect(calls['expert-persona']).toEqual({
    type: 'expert-persona', command: 'exec', promptMode: 'free', model: 'claude-opus-5-5', effort: 'xhigh', sandbox: 'read-only', stepped: true,
    provider: 'claude', fallback: [{ provider: 'codex', model: 'gpt-6.2-sol', effort: 'xhigh' }],
  })
  const secondOpinion = w.agentTypes.find((t: any) => t.name === 'second-opinion')
  expect(secondOpinion.description.startsWith('Claude judges a decision')).toBe(true)
  expect(w.modelsCalls).toBe(0)
})

const loadDispatch = ($: any) => $.skill.prompt({ skill: 'msgate-agents:dispatch', text: 'Dispatch' })
const offer = ($: any, agent: string) => $.agent.offer({ agent, description: '', source: 'plugin', provider: { plugin: 'msgate-agents', tier: 'user' } } as any)
const TYPES = ['adhoc', 'code-review', 'cross-check', 'delegation', 'expert-persona', 'second-opinion']

const BAD_SETTINGS: [string, Record<string, unknown>, string, string][] = [
  ['an unknown primary provider', { primary_provider: 'openai' }, 'primary_provider', 'openai'],
  ['an empty primary provider', { primary_provider: '' }, 'primary_provider', '""'],
  ['a primary model with a comma', { primary_model: 'gpt-6,2' }, 'primary_model', 'gpt-6,2'],
  ['an unknown fallback provider', { fallback_provider: 'gemini' }, 'fallback_provider', 'gemini'],
  ['a fallback model with an equals sign', { fallback_model: 'a=b' }, 'fallback_model', 'a=b'],
  ['an effort Claude does not take', { fallback_effort: 'turbo' }, 'fallback_effort', 'turbo'],
  ['an effort Codex does not take', { fallback_provider: 'codex', fallback_model: 'gpt-6.2-sol', fallback_effort: 'max' }, 'fallback_effort', 'max'],
  // Changing a provider alone keeps the other provider's default model.
  ['claude as the primary with the codex default model', { primary_provider: 'claude' }, 'primary_model', 'gpt-6.2-sol'],
  ['codex as the fallback with the claude default model', { fallback_provider: 'codex' }, 'fallback_model', 'claude-opus-5-5'],
]

test('a provider with an empty model runs on the provider\'s own default', { options: { primary_provider: 'claude', primary_model: '', fallback_provider: 'codex', fallback_model: '' } }, async ($, on) => {
  const w = world(on, present('1.7.0'))
  await $.session.start(START)

  expect(w.toasts).toEqual([])
  const call = byType(w)['second-opinion']
  expect('model' in call).toBe(false)
  expect(call.provider).toBe('claude')
  expect(call.fallback).toEqual([{ provider: 'codex', effort: 'high' }])
})

for (const [label, options, field, value] of BAD_SETTINGS) {
  test('a setting with ' + label + ' is refused with one toast naming it, and no type is backed or offered', { options }, async ($, on) => {
    const w = world(on, present('1.7.0'))
    await $.session.start(START)
    await loadDispatch($)

    expect(w.toasts).toHaveLength(1)
    expect(w.toasts[0]).toContain(field)
    expect(w.toasts[0]).toContain(value)
    expect(w.backCalls.filter((c: any) => c.type !== 'run')).toEqual([])
    for (const name of TYPES) expect(await offer($, 'msgate-agents:' + name)).toEqual({ isOffered: false })
  })
}

test('a refused setting shows its notice once across reloads, and again when it comes back after a start that refused nothing', { options: { primary_provider: 'claude', primary_model: 'claude-opus-5-5' } }, async ($, on) => {
  // A claude primary is refused below engine 1.7.0 and accepted from it, so the engine found decides each start.
  const versions = ['1.6.9', '1.6.9', '1.7.0', '1.6.9']
  const w = world(on, present(async () => versions.shift() as string))

  await $.session.start(START)
  await $.session.start(START)
  expect(w.toasts).toHaveLength(1)
  expect(w.debugLogs.filter((line) => line.includes('primary_provider'))).toHaveLength(2)

  await $.session.start(START)
  await $.session.start(START)
  expect(w.toasts).toHaveLength(2)
})

test('the fallback settings are not read while the fallback is switched off', { options: { fallback_enabled: false, fallback_provider: 'gemini' } }, async ($, on) => {
  const w = world(on, present('1.7.0'))
  await $.session.start(START)

  expect(w.toasts).toEqual([])
  expect(w.backCalls.filter((c: any) => c.type !== 'run')).toHaveLength(6)
})

const CATALOG = { provider: 'codex', models: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6-luna'].map((id) => ({ id, name: id, visibility: 'list' })) }

test('a model variant runs on its own model with the same provider and fallback chain as its base', async ($, on) => {
  const w = world(on, present('1.7.0'))
  w.catalog = async () => CATALOG
  await $.session.start(START)

  expect(byType(w)['second-opinion-gpt-6-2-astra']).toEqual({
    type: 'second-opinion-gpt-6-2-astra', command: 'exec', promptMode: 'free', model: 'gpt-6.2-astra', effort: 'high', sandbox: 'read-only', purpose: 'second-opinion', stepped: true,
    provider: 'codex', fallback: [opus('high')],
  })
  expect(byType(w)['adhoc-gpt-6-luna'].fallback).toEqual([opus()])
})

test('the base that runs on the configured primary model gets no variant of it, and gets one of the model it no longer runs', { options: { primary_model: 'gpt-6.2-astra' } }, async ($, on) => {
  const w = world(on, present('1.7.0'))
  w.catalog = async () => CATALOG
  await $.session.start(START)

  const secondOpinions = w.backCalls.map((c: any) => c.type).filter((t: string) => t.startsWith('second-opinion-'))
  expect(secondOpinions).toEqual(['second-opinion-gpt-6-2-sol'])
})

const HANDOFF = 'msgate: the hand-off to the agent failed, so this is not its answer.'
// What the engine's row answers when `msgate send` exits 6 on a conversation that ended on claude.
const ENDED_ON_CLAUDE = HANDOFF + ' msgate exited 6 (not_resumable): conversation c-20261209T183835Z-b6037fa8 is not resumable: provider "claude" keeps no session to continue'
const report = ($: any, subagentType: string, text: string) =>
  $.agent.report({ agentId: 'a1', subagentType, provider: { plugin: subagentType.split(':')[0], tier: 'user' }, status: 'completed', text })

test('a follow-up refused because the answer came from the claude fallback reads as that, and asks for a new agent', async ($, on) => {
  world(on, present('1.7.1'))
  await $.session.start(START)

  const { text } = await report($, 'msgate-agents:second-opinion', ENDED_ON_CLAUDE)
  expect(text.startsWith('msgate: ')).toBe(true)
  expect(text).toContain('Claude fallback')
  expect(text).toContain('keeps no session')
  expect(text).toContain('new agent')
  expect(text).not.toContain('hand-off to the agent failed')
})

test('any other report passes as it was: another exit 6, another hand-off failure, an answer, another plugin\'s agent', async ($, on) => {
  world(on, present('1.7.1'))
  await $.session.start(START)

  const noSession = HANDOFF + ' msgate exited 6 (not_resumable): conversation c-1 is not resumable: the provider never reported a provider session id for it'
  expect((await report($, 'msgate-agents:second-opinion', noSession)).text).toBe(noSession)
  expect((await report($, 'msgate-agents:delegation', HANDOFF + ' msgate exited 2: bad flag')).text).toBe(HANDOFF + ' msgate exited 2: bad flag')
  expect((await report($, 'msgate-agents:adhoc', 'pong')).text).toBe('pong')
  expect((await report($, 'other-plugin:helper', ENDED_ON_CLAUDE)).text).toBe(ENDED_ON_CLAUDE)
})

test('a primary provider other than codex on an engine before 1.7.0 is refused naming the engine version it needs', { options: { primary_provider: 'claude', primary_model: 'claude-opus-5-5' } }, async ($, on) => {
  const w = world(on, present('1.6.9'))
  await $.session.start(START)

  expect(w.toasts).toHaveLength(1)
  expect(w.toasts[0]).toContain('primary_provider')
  expect(w.toasts[0]).toContain('1.7.0')
  expect(w.backCalls.filter((c: any) => c.type !== 'run')).toEqual([])
})
