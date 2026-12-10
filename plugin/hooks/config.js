// Who answers the agent types: the primary provider and model, and the provider
// the engine falls back to when the primary cannot take the call. Read from the
// plugin's options (the manifest's userConfig). Pure: nothing here touches the
// mods API.

const DEFAULTS = {
  primary_provider: 'codex',
  primary_model: 'gpt-6.2-sol',
  fallback_enabled: true,
  fallback_provider: 'claude',
  fallback_model: 'claude-opus-5-5',
  fallback_effort: '',
  agent_timeout_minutes: '',
}

// The agent time limit is set in whole minutes, up to a day: longer is more
// likely seconds typed as minutes (MSGATE_AGENT_TIMEOUT takes seconds) than a
// wish. The engine takes it in seconds.
const MAX_TIMEOUT_MINUTES = 1440
const WHOLE_MINUTES = /^[1-9][0-9]*$/
const SECONDS_PER_MINUTE = 60

// The providers msgate runs, each with the efforts its CLI takes. A provider
// msgate adds is named here before a setting can pick it.
const EFFORTS = {
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh'],
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
}

// The engine passes a model to the provider as one `key=value` field of a
// comma-separated flag, so neither character may appear in one.
const MODEL_PATTERN = /^[^\s,=]+$/

// The model ids each provider's own models are named with. A model of another
// provider's family is refused: the host fills in each unset setting with its
// default, so a provider changed alone keeps the other provider's default model
// and every call would fail at the provider.
const MODEL_FAMILIES = {
  codex: /^(gpt-|codex-|o\d)/,
  claude: /^(claude-|opus|sonnet|haiku|fable)/,
}

function familyOf(model) {
  return Object.keys(MODEL_FAMILIES).find((provider) => MODEL_FAMILIES[provider].test(model))
}

function optionOf(options, key) {
  const value = options?.[key]
  return value === undefined ? DEFAULTS[key] : value
}

function refusal(field, value, reason) {
  return { problem: { field, value, reason } }
}

function providerRefusal(field, value) {
  if (typeof value === 'string' && Object.hasOwn(EFFORTS, value)) return null
  return refusal(field, value, 'the provider is one of ' + Object.keys(EFFORTS).join(', '))
}

function modelRefusal(field, value, provider) {
  if (value === '') return null
  if (typeof value !== 'string' || !MODEL_PATTERN.test(value)) {
    return refusal(field, value, 'a model id holds no space, "," or "=" (empty for the provider\'s default)')
  }
  const family = familyOf(value)
  if (family === undefined || family === provider) return null
  return refusal(field, value, 'it is a ' + family + ' model, and the provider is ' + provider + ' (empty for the provider\'s default)')
}

function effortRefusal(provider, value) {
  if (value === '' || EFFORTS[provider].includes(value)) return null
  return refusal('fallback_effort', value, provider + ' takes ' + EFFORTS[provider].join(', ') + ' (empty for each type\'s own effort)')
}

function readPrimary(options) {
  const primary = { provider: optionOf(options, 'primary_provider'), model: optionOf(options, 'primary_model') }
  return providerRefusal('primary_provider', primary.provider) ?? modelRefusal('primary_model', primary.model, primary.provider) ?? { primary }
}

function readFallback(options) {
  if (optionOf(options, 'fallback_enabled') !== true) return { fallback: null }
  const fallback = { provider: optionOf(options, 'fallback_provider'), model: optionOf(options, 'fallback_model'), effort: optionOf(options, 'fallback_effort') }
  return (
    providerRefusal('fallback_provider', fallback.provider) ??
    modelRefusal('fallback_model', fallback.model, fallback.provider) ??
    effortRefusal(fallback.provider, fallback.effort) ?? { fallback }
  )
}

// The host loads the module only with a text value here, so only the text is
// checked.
function readTimeout(options) {
  const value = optionOf(options, 'agent_timeout_minutes')
  if (value === '') return { timeout: null }

  const minutes = WHOLE_MINUTES.test(value) ? Number(value) : null
  if (minutes === null || minutes > MAX_TIMEOUT_MINUTES) {
    return refusal('agent_timeout_minutes', value, 'it takes whole minutes from 1 to ' + MAX_TIMEOUT_MINUTES + ' (empty for MSGATE_AGENT_TIMEOUT, in seconds, or the engine\'s 45 minutes)')
  }
  return { timeout: minutes * SECONDS_PER_MINUTE }
}

// readConfig turns the plugin's options into `{ config: { primary, fallback,
// timeout } }`, where `fallback` is null when it is switched off, `timeout` is
// the agent time limit in seconds or null when none is set, and an empty text
// stands for "the provider's own default"; or `{ problem: { field, value,
// reason } }` for the first setting it refuses. A setting is never replaced by
// its default.
export function readConfig(options) {
  const primary = readPrimary(options)
  if (primary.problem !== undefined) return primary
  const fallback = readFallback(options)
  if (fallback.problem !== undefined) return fallback
  const timeout = readTimeout(options)
  if (timeout.problem !== undefined) return timeout
  return { config: { primary: primary.primary, fallback: fallback.fallback, timeout: timeout.timeout } }
}

// problemText is the notice for a refused setting.
export function problemText({ field, value, reason }) {
  return 'msgate-agents: the setting ' + field + ' is ' + JSON.stringify(value) + ', which is refused: ' + reason + '. No agent type is offered until it is fixed (/config).'
}

// chainOf is the `fallback` list of a type whose own effort is `effort`
// (undefined when the type leaves it to the provider): one candidate, with the
// configured effort, else the type's own.
export function chainOf(fallback, effort) {
  const candidate = { provider: fallback.provider }
  if (fallback.model !== '') candidate.model = fallback.model
  const chosen = fallback.effort !== '' ? fallback.effort : effort
  if (chosen !== undefined) candidate.effort = chosen
  return [candidate]
}
