import { DISPATCH_SKILL, agentSpecs, agentTypeNames, backArgs, baseModelOf, canRunOn, hasModels, hasTimeout, isRunType, typeOf, variantBackArgs, variantSpecs } from './agents.js'
import { problemText, readConfig } from './config.js'
import { hasModelPolicy, modelVariants } from './models.js'
import { followUpText } from './reports.js'
import { startRunRows, stopRunRows } from './rows.js'

// Set once the dispatch skill has loaded in this session; the agent types are
// offered to the model only then. Session state is never shared with another
// session, so no session can close another's gate.
const DISPATCH_LOADED = { plugin: 'msgate-agents', key: 'dispatchLoaded' }
// The types the engine backed at this session's start: only these are offered.
const BACKED_TYPES = { plugin: 'msgate-agents', key: 'backedTypes' }
// The names of the variants registered so far in this session. Only ever grows:
// the host keeps a registered type for the session, so a reload that finds no
// catalog must still know them to keep them hidden.
const VARIANTS = { plugin: 'msgate-agents', key: 'variants' }
// Set once the session was told the engine is missing, so a reload says nothing more.
const ENGINE_NOTICE = { plugin: 'msgate-agents', key: 'engineNoticeShown' }
// The refused-setting notice the session was last shown, so a reload that
// refuses the same setting says nothing more. A start that refuses nothing
// clears it.
const SETTINGS_NOTICE = { plugin: 'msgate-agents', key: 'settingsNoticeShown' }

const ENGINE_MAJOR = 1
const NEEDS_ENGINE = 'msgate-agents needs the msgate engine plugin ' + ENGINE_MAJOR + '.x'

function messageOf(error) {
  return String(error && error.message ? error.message : error)
}

// engineVersion asks the engine for its version: the version found, or why the
// engine cannot be used. Rejections and a missing interface are the same case.
async function engineVersion($) {
  try {
    const version = await $.msgate.version()
    const isUsable = typeof version === 'string' && Number(version.split('.')[0]) === ENGINE_MAJOR
    return isUsable ? { version } : { version: typeof version === 'string' ? version : null, problem: 'the engine is version ' + String(version) }
  } catch (error) {
    return { version: null, problem: messageOf(error) }
  }
}

async function noteMissingEngine($, found) {
  if ((await $.state.get(ENGINE_NOTICE)).value === true) return
  await $.state.set(ENGINE_NOTICE, true)
  await $.ui.toast(found.version === null ? NEEDS_ENGINE : NEEDS_ENGINE + ' (found ' + found.version + ')')
  $.ui.log('msgate-agents: the msgate engine cannot be used, so no agent type is offered: ' + found.problem, { to: 'debug' })
}

// backTypes hands each type's profile to the engine and returns the names it
// backed; a refusal hides only that type.
async function backTypes($, version, config) {
  const backed = []
  for (const name of agentTypeNames()) {
    try {
      await $.msgate.backType(backArgs(name, version, config))
      backed.push(name)
    } catch (error) {
      $.ui.log('msgate-agents: the engine refused to back agent type ' + name + ': ' + messageOf(error), { to: 'debug' })
    }
  }
  return backed
}

async function registerAgentTypes($, version, config) {
  for (const spec of agentSpecs(version, config)) {
    try {
      await $.agent.register(spec)
    } catch (error) {
      // One type that fails to register must not keep the others from it.
      $.ui.log('msgate-agents: could not register agent type ' + spec.name + ': ' + messageOf(error), { to: 'debug' })
    }
  }
}

// catalogVariants asks the engine for the provider's models and returns the
// variants they call for. Any failure, an engine with no `models` among them,
// leaves the session with the types it has.
async function catalogVariants($, config) {
  try {
    // `$.msgate.models` appears only as a call: the host's loader rejects it
    // used as a value (a `typeof` test) and drops the whole module. A missing
    // function is a TypeError and takes the same path as any catalog failure.
    return modelVariants(await $.msgate.models(), (base) => baseModelOf(base, config))
  } catch (error) {
    $.ui.log('msgate-agents: no model variants this session: ' + messageOf(error), { to: 'debug' })
    return []
  }
}

async function registerVariants($, version, variants, config) {
  const registered = []
  for (const [index, spec] of variantSpecs(version, variants, config).entries()) {
    try {
      await $.agent.register(spec)
      registered.push(variants[index])
    } catch (error) {
      $.ui.log('msgate-agents: could not register agent type ' + spec.name + ': ' + messageOf(error), { to: 'debug' })
    }
  }
  // A record that is not a list is written over.
  const known = await variantNames($).catch(() => [])
  await $.state.set(VARIANTS, [...new Set([...known, ...registered.map((variant) => variant.name)])])
  return registered
}

// addVariants registers the variants the catalog calls for and backs them with
// the engine, once the types of the session are in place. It returns the names
// the engine backed. The catalog is the default provider's, so it is read only
// when the primary provider is one whose models make variants.
async function addVariants($, version, config) {
  if (!hasModels(version) || !hasModelPolicy(config.primary.provider)) return []
  const registered = await registerVariants($, version, await catalogVariants($, config), config)
  const backed = []
  for (const variant of registered) {
    try {
      await $.msgate.backType(variantBackArgs(variant, version, config))
      backed.push(variant.name)
    } catch (error) {
      $.ui.log('msgate-agents: the engine refused to back agent type ' + variant.name + ': ' + messageOf(error), { to: 'debug' })
    }
  }
  return backed
}

async function isOffered($, type) {
  if ((await $.state.get(DISPATCH_LOADED)).value !== true) return false
  const backed = (await $.state.get(BACKED_TYPES)).value
  return Array.isArray(backed) && backed.includes(type)
}

async function variantNames($) {
  const { value } = await $.state.get(VARIANTS)
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new TypeError('the record of variants is not a list')
  return value
}

// isOurs tells whether an agent is one of this plugin's. When the variants
// cannot be read or are not a list, every agent named for the plugin counts as its own, so none
// reaches the model without its gate.
async function isOurs($, agent) {
  try {
    return isRunType($.plugin.name, agent) || typeOf($.plugin.name, agent, await variantNames($)) !== null
  } catch {
    return agent.startsWith($.plugin.name + ':')
  }
}

// settingsFor is the configuration read from the options, or the problem with
// it, for an engine of this version.
function settingsFor(read, version) {
  if (read.problem !== undefined) return read
  const provider = read.config.primary.provider
  if (canRunOn(version, provider)) return read
  return { problem: { field: 'primary_provider', value: provider, reason: 'a provider other than codex needs the msgate engine 1.7.0 or later, and this one is ' + version } }
}

// The configuration the types are registered with when the settings are
// refused: they are registered hidden, so only their names matter.
const DEFAULT_CONFIG = readConfig({}).config

// noteIgnoredTimeout says why a time limit from the settings does not reach an
// engine that drops it.
function noteIgnoredTimeout($, version, config) {
  if (config.timeout === null || hasTimeout(version)) return
  $.ui.log('msgate-agents: the setting agent_timeout_minutes needs the msgate engine 1.8.0 or later, and this one is ' + version + ', so the agents run with no time limit', { to: 'debug' })
}

// backEverything backs the six types, the hidden run type and the model
// variants, in that order, and records what the engine backed.
async function backEverything($, version, config) {
  noteIgnoredTimeout($, version, config)
  await $.state.set(SETTINGS_NOTICE, null)
  const backed = await backTypes($, version, config)
  await $.state.set(BACKED_TYPES, backed)
  await startRunRows($, version)
  const backedVariants = await addVariants($, version, config)
  if (backedVariants.length > 0) await $.state.set(BACKED_TYPES, [...backed, ...backedVariants])
}

// refuseSettings backs no type of the six, so none is offered, and says why.
async function refuseSettings($, version, problem) {
  await $.state.set(BACKED_TYPES, [])
  await startRunRows($, version)

  const notice = problemText(problem)
  $.ui.log(notice, { to: 'debug' })
  if ((await $.state.get(SETTINGS_NOTICE)).value === notice) return
  await $.state.set(SETTINGS_NOTICE, notice)
  await $.ui.toast(notice)
}

export function register(on, options) {
  const read = readConfig(options)

  on('session.start', async ($, e, next) => {
    const found = await engineVersion($)
    const settings = settingsFor(read, found.version)
    await registerAgentTypes($, found.version, settings.config ?? DEFAULT_CONFIG)

    if (found.problem !== undefined) {
      await $.state.set(BACKED_TYPES, [])
      stopRunRows()
      await noteMissingEngine($, found)
    } else if (settings.problem !== undefined) {
      await refuseSettings($, found.version, settings.problem)
    } else {
      await backEverything($, found.version, settings.config)
    }
    return next(e)
  })

  on('skill.prompt', async ($, e, next) => {
    if (e.skill === $.plugin.name + ':' + DISPATCH_SKILL) await $.state.set(DISPATCH_LOADED, true)
    return next(e)
  })

  on('agent.offer', async ($, e, next) => {
    if (isRunType($.plugin.name, e.agent)) return { isOffered: false }
    const type = typeOf($.plugin.name, e.agent, await variantNames($))
    if (type === null) return next(e)
    return (await isOffered($, type)) ? next(e) : { isOffered: false }
  }).catch(async ($, e, next) => (next.called || !(await isOurs($, e.agent)) ? next(e) : { isOffered: false }))

  on('agent.report', async ($, e, next) => {
    const text = (await isOurs($, e.subagentType)) ? followUpText(e.text) : null
    return next(text === null ? e : { ...e, text })
  })
}
