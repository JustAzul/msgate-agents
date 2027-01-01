# msgate-agents

[![ci](https://github.com/JustAzul/msgate-agents/actions/workflows/ci.yml/badge.svg)](https://github.com/JustAzul/msgate-agents/actions/workflows/ci.yml)
[![dist](https://github.com/JustAzul/msgate-agents/actions/workflows/dist.yml/badge.svg)](https://github.com/JustAzul/msgate-agents/actions/workflows/dist.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**`msgate-agents` is a Claude Code plugin that gives Claude six ready-made
agents: a second opinion, a code review, a cross-check, an expert persona,
delegated work and an open question for another agent (Codex by default, with
Claude as its fallback, both [configurable](#who-answers)).** Claude
calls them through the Agent tool; each one shows as a native background agent
whose row streams what the other agent is doing, and whose report comes back to
Claude when the run ends. A SendMessage to the agent continues the same
conversation.

The plugin runs nothing itself. It registers the agent types, hands each type's
profile (model, effort, sandbox) to the **msgate engine plugin**, and ships the
dispatch skill that tells Claude when and how to use them. The engine runs the
other agent, records the run with its cost, and answers the agent's row. It
lives in [`JustAzul/cc-msgate`](https://github.com/JustAzul/cc-msgate); this
plugin never runs its binary.

This repository was named `agentcli` until the engine and the agents were split
into two plugins.

## Contents

- [Install](#install)
- [The six agents](#the-six-agents)
- [Who answers](#who-answers)
- [Time limit](#time-limit)
- [When the engine is missing](#when-the-engine-is-missing)
- [The hidden run row](#the-hidden-run-row)
- [The dispatch skill](#the-dispatch-skill)
- [State after the rename](#state-after-the-rename)
- [Working on the plugin](#working-on-the-plugin)
- [License](#license)

## Install

`msgate-agents` needs the msgate engine plugin, version 1.x. Add both
marketplaces and install both plugins:

```sh
claude plugin marketplace add JustAzul/cc-msgate
claude plugin marketplace add JustAzul/msgate-agents
claude plugin install msgate@cc-msgate
claude plugin install msgate-agents@msgate-agents
```

Neither plugin declares the other as a dependency: this one looks for the engine
when the session starts. Restart Claude Code after installing. The engine needs
the provider CLI on `PATH` and logged in (`codex` for the Codex provider,
`claude` for the Claude fallback); see its README.

Which engine version unlocks what:

| Engine | What the plugin does with it |
|---|---|
| 1.0 | the six agent types, and the band alone for flagged runs |
| 1.1 or later | also the [hidden run row](#the-hidden-run-row) |
| 1.4 or later | also the [model types](#the-six-agents) and, for every type and for the hidden run row, [steps](#the-hidden-run-row) |
| 1.7 or later | also the [primary provider and the fallback](#who-answers) of every type |
| 1.8 or later | also the [time limit](#time-limit) of every run, and a trailer that names the fallback that answered |

With an engine below 1.4 the plugin works as it did before: no model types and
no steps. Below 1.7 every type runs on Codex with the configured primary model
and no fallback. Below 1.8 a run has no time limit.

### Update

```sh
claude plugin marketplace update msgate-agents
claude plugin update msgate-agents@msgate-agents
```

Restart Claude Code to load the new version. The engine updates the same way
(`claude plugin update msgate@cc-msgate`); this plugin's model types and steps
need its version 1.4 or later.

## The six agents

Call the Agent tool with `subagent_type` set to `msgate-agents:<type>`, a short
`description` and a prompt that stands on its own: the agent sees nothing of the
session. The profile of each type is handed to the engine at every session
start.

| Type | Use when | Model | Effort | Sandbox |
|---|---|---|---|---|
| `second-opinion` | judge a decision, plan or design already drafted | gpt-6.2-sol | high | read-only |
| `code-review` | an independent review of a diff; the prompt is the target: `uncommitted`, `base <branch>` or `commit <sha>` | gpt-6.2-sol | high | read-only |
| `cross-check` | look over finished code, named by file, for what was missed | gpt-6.2-sol | high | read-only |
| `expert-persona` | a judgment question answered as a senior practitioner of a field | gpt-6.2-sol | xhigh | read-only |
| `delegation` | well-scoped mechanical work; the only type that writes files | gpt-6.2-sol | medium | workspace-write |
| `adhoc` | anything else | provider default | provider default | read-only |

The model column is the default primary model; [the settings](#who-answers)
change it.

The types are offered to Claude only once the dispatch skill has loaded in the
session, and only when the engine was found. Each description says the type is
used only when the user asks for another agent.

With an engine from 1.4 on, the plugin asks it for the provider's model catalog
at session start and adds a type for some of the models of `second-opinion` and
`adhoc`, named `second-opinion-<model>` and `adhoc-<model>`; the table above
keeps its six rows. A type is added for a model when:

- its id is `gpt-<major>[.<minor>]-<family>` with a major of 6 or more;
- it is the newest version of its family among the models the provider does not
  hide (visibility `hide`);
- it is not the model the base type already runs, and, for `second-opinion`, its
  family is not `luna`.

The name is the base, a hyphen and the model id in lower case, with every
character other than a letter, a digit or `-` turned into `-`: a catalog that
lists `gpt-6-astra` adds `msgate-agents:second-opinion-gpt-6-astra` and
`msgate-agents:adhoc-gpt-6-astra`. A variant runs as its base does, with the
same effort and sandbox, on its model, and records its runs under the base's
purpose, so the statistics and the time estimate stay with the base. Its
description is the base's, plus `Runs on the model <id>.`. The list follows the
catalog of the session: when the engine cannot answer it, only the six types
exist and the reason goes to the debug log. Variants are offered under the same
rules as the six.

If the engine fails to answer a request, the type's fallback (a Haiku model
with only the `Read` tool) answers `msgate: the hand-off to the agent failed, so
this is not its answer.`, so a failed hand-off never passes for the other
agent's opinion.

## Who answers

Every type runs on a primary provider and model, and, with a msgate engine from
1.7 on, falls back to a second provider when the primary cannot take the call:
out of quota, rate-limited or logged out. The engine decides when to fall over
and records every attempt; a transient failure (network, 5xx) is retried on the
primary, up to 10 attempts over about an hour, cut short by the
[time limit](#time-limit) with an engine from 1.8 on, and never falls over. Both
are plugin settings, set per install, so a consumer changes them without
touching the code:

| Setting | Default | Meaning |
|---|---|---|
| `primary_provider` | `codex` | the provider every type runs on first: `codex` or `claude` |
| `primary_model` | `gpt-6.2-sol` | its model, for every type but `adhoc`; empty for the provider's default |
| `fallback_enabled` | `true` | `false` runs the primary alone |
| `fallback_provider` | `claude` | the provider that answers when the primary cannot: `codex` or `claude` |
| `fallback_model` | `claude-opus-5-5` | its model; empty for the provider's default |
| `fallback_effort` | empty | its effort for every type; empty for each type's own effort |
| `agent_timeout_minutes` | empty | the [time limit](#time-limit) of each run, in minutes |

Change them in `/config` (the `msgate-agents` rows), at install, or in
`settings.json` under `pluginConfigs` → the plugin's id → `options`. A change
reloads the plugin. The plugin checks every value: a provider it does not know,
a model holding a space, `,` or `=`, a model of the other provider's family
(`gpt-…` on `claude`, `claude-…` on `codex`: changing a provider alone keeps the
other provider's default model, so set its model too, or leave it empty), or an
effort the fallback provider does not
take (Codex: `minimal`, `low`, `medium`, `high`, `xhigh`; Claude: `low`,
`medium`, `high`, `xhigh`, `max`) is refused, never replaced by its default:
the session shows a notice naming the setting and offers no type until it is
fixed. A primary provider other than `codex` needs the engine 1.7 or later and
is refused the same way below it. With `claude` as the primary, the model types
are not added: the catalog they come from is Codex's.

The Claude provider keeps no session. A conversation whose last answer came
from the Claude fallback cannot take a follow-up: a SendMessage to that agent
answers `msgate: this agent's last answer came from the Claude fallback, which
keeps no session, so a follow-up cannot continue it.` and asks for a new agent.

With an engine from 1.8 on, the trailer of an agent's first answer names the
fallback when the fallback gave it: `[msgate run <id> · conversation <id> ·
<outcome> · answered by <provider>[/<model>], fallback from
<provider>[/<model>]: <reason>]`. A first answer without that part came from the
primary; a run that failed never has it. A follow-up is answered by whoever gave
the first answer, with no fallback of its own, and its trailer does not say who.
Below 1.8 no trailer names who answered, and neither does the result of a run
started from the CLI or the engine's `run` tool; for a run with a fallback,
`msgate status <run_id>` does (`provider:` and one `attempt` line per try).

## Time limit

With a msgate engine from 1.8 on, every run of an agent ends when its time
limit passes: the first turn, its retries and its fallback included, and each
follow-up. A run cut off ends with the outcome `timeout`, and the agent answers
`msgate run <id> ended timeout: the provider timed out after <limit>`; a retry
whose wait would pass the limit is not made, and the run ends `failed`. A
primary that hangs uses the whole limit, so the fallback does not run.

The limit is, first to last:

1. the setting `agent_timeout_minutes`, in whole minutes from 1 to 1440, when it
   is set;
2. else the environment variable `MSGATE_AGENT_TIMEOUT` of Claude Code, in
   **seconds**, `0` for no limit, which the engine reads and which also bounds
   the rows of other plugins;
3. else the engine's default, 45 minutes.

The setting is empty by default, so the environment variable or the default
applies. Once it is set, it wins over `MSGATE_AGENT_TIMEOUT`, `0` included; to
run these agents with no limit, leave it empty and set `MSGATE_AGENT_TIMEOUT=0`.
A value that is not a whole number of minutes in that range (`0`, `45m`, `1.5`,
`1441`) is refused like any other setting: a notice names it and no type is
offered until it is fixed. In `settings.json` the value is text (`"30"`, not
`30`): Claude Code does not load the plugin's module with a number there. Below
the engine 1.8 a valid value has no effect, and a debug line says so; a bad one
is refused all the same.

## When the engine is missing

At session start the plugin asks the engine for its version. When the engine is
not installed, refuses the call, or is not version 1.x, the session shows one
notice, `msgate-agents needs the msgate engine plugin 1.x` (followed by the
version found, if any), and no agent type is offered. When the engine refuses
the profile of one type, that type alone is hidden and the refusal goes to the
debug log.

## The hidden run row

With a msgate engine from 1.1 on, the plugin also registers a hidden type,
`msgate-agents:run`. It is not one of the agents above and Claude never picks
it: it is offered to no model, whether or not the dispatch skill has loaded. It
exists only so that a run started outside an agent and flagged for agent
feedback can show as a row in the agent list: a run a hook or the command line
started with `--agent-feedback`, and, with an engine from 1.4 on, a job started
with the engine's `mcp__msgate__run` tool. The engine answers that row with the
run's progress and its outcome.

Every 5 seconds the plugin asks the engine for the flagged runs that have no row
yet and opens one row per run, with the prompt `msgate run <run_id>` and the
description `<purpose> · <source>`. The engine, not this plugin, then rewrites
that prompt to the run id, a blank line and the whole prompt of the run, so the
agent list and the transcript of the row show what the run was asked; see
[Hidden rows](https://github.com/JustAzul/cc-msgate#hidden-rows) in the
engine's README for its limits.

The row opens in every permission mode, `auto` included. The engine refuses it
only when the environment variable `MSGATE_ROW_MODE` is set to `auto`; the run
then stays in the band. A run is
tried once per session: when the engine refuses the row or the call fails, the
reason goes to the debug log, one line for that run, and the run is not tried
again. A run with no row keeps showing in the band above the prompt.

With an engine from 1.4 on, the plugin declares the hidden type, like the others,
as stepped and lists the engine's `mcp__msgate__progress` tool among its tools.
The engine then follows the run in steps: each step covers a window of entries
(the engine's `liveSummaryEvery` setting) and ends with that window's label as
text, which stays in the row's history instead of being drawn only while the run
works. A row falls back to one step when summaries are off or the session has no
screen (`claude -p`); the engine's README describes the rules.

With an engine at 1.0.x the type is not registered, the plugin starts no timer
and the band alone shows the runs.

## The dispatch skill

`msgate-agents:dispatch` teaches Claude to pick the right agent, to write a
prompt that carries its own context, to continue a conversation, to read a
result, and to report another agent's findings with attribution and open
disagreement instead of applying its patches. It prefers an agent type, a model
type included, to the engine's `run` tool, and keeps the tool for what a type
does not carry: a `sandbox` other than the type's, a `cwd`, a `provider` other
than the types' primary, or the `conversation_id` of a conversation no agent type holds. It
also covers the `jobs` tool and the `msgate` command line, with the explicit
`--model`, `--effort` and `--sandbox` each purpose needs, since the command line
applies no profile.

## State after the rename

Moving from the `agentcli` plugin to `msgate` and `msgate-agents` starts their
Claude Code state empty under the new names:

- the engine's `summaries` setting returns to its default, on;
- an agent row of the old plugin cannot be continued;
- finish notices the old plugin had not delivered are not carried over: their
  results stay readable with `msgate result <run_id>`.

## Working on the plugin

The plugin is JavaScript and a skill. There is no binary, no Go and no
container to build.

```sh
make test           # mod tests (claude plugin test), manifests, dist tree, release scripts
make verify-plugin  # loads the plugin in a model-free claude -p
make dist           # builds the tree CI publishes to the dist branch on a release, in dist/
```

`make test` needs `claude` and `jq` on the PATH. Run `make test` and `make
verify-plugin` before every push that touches `plugin/`: a module that fails to
load takes the plugin's hooks with it for the whole session. See `AGENTS.md` for
the versioning rule.

CI runs the PII scan on the tracked files and on the built `dist` tree, using
the scanner of the engine repository at a pinned version.

## License

MIT. See [LICENSE](LICENSE).
