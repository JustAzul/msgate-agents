// What a report of one of the plugin's agents says when the engine refused a
// follow-up. Pure: it reads a report's text and returns the text to deliver.
import { HANDOFF_FAILED, providerName } from './agents.js'

// The engine's row answers a follow-up it could not start with HANDOFF_FAILED
// and the `msgate send` failure. Exit 6 with this wording is a conversation
// whose last answer came from a provider that keeps no session (the claude
// fallback), which no follow-up can continue.
const ENDED_WITHOUT_SESSION = /^msgate exited 6 \(not_resumable\): .*provider "([^"]+)" keeps no session to continue/

// followUpText is the text to deliver in place of a report's, or null to keep it.
export function followUpText(text) {
  if (typeof text !== 'string' || !text.startsWith(HANDOFF_FAILED + ' ')) return null
  const match = ENDED_WITHOUT_SESSION.exec(text.slice(HANDOFF_FAILED.length + 1))
  if (match === null) return null
  return (
    "msgate: this agent's last answer came from the " + providerName(match[1]) + ' fallback, which keeps no session, so a follow-up cannot continue it.' +
    ' Start a new agent with a prompt that stands on its own and carries what the follow-up needs.'
  )
}
