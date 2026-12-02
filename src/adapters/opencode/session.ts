// Session lookups backed by the TUI store, with a server fallback.

import type { SessionPort, SessionSnapshot } from "../../application/ports.js"
import type { TuiContext } from "./context.js"

/**
 * The given session's title and project directory. The TUI store is
 * populated asynchronously: a session that just started (and whose title is
 * generated moments after creation) may be missing or title-less locally
 * while the server already knows it. `session.sync` pulls the current record
 * from the server into the store.
 */
async function readSessionInfo(context: TuiContext, sessionID: string): Promise<SessionSnapshot> {
  const read = (): SessionSnapshot => {
    const session = context.data.session.get(sessionID)
    return {
      title: session?.title || "",
      directory: session?.location?.directory || "",
      found: session !== undefined,
    }
  }

  let local = read()
  if (!local.title) {
    try {
      await context.data.session.sync(sessionID)
    } catch {
      // Keep the local snapshot.
    }
    local = read()
  }
  if (local.title && local.directory) return local

  // Fallback for older store APIs without a session-level sync.
  try {
    const info = await context.client.session.get({ sessionID })
    if (info?.id || info?.title) {
      return {
        title: info.title || local.title,
        directory: info.location?.directory || local.directory,
        found: true,
      }
    }
  } catch {
    // The store snapshot is the best we have.
  }
  return local
}

function newestAssistantText(
  messages: ReturnType<TuiContext["data"]["session"]["message"]["list"]>,
): string {
  let best: { text: string; created: number } | null = null
  for (const message of messages) {
    if (message.type !== "assistant") continue
    const text = message.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n\n")
      .trim()
    const created = message.time?.created ?? 0
    if (text && (!best || created >= best.created)) best = { text, created }
  }
  return best?.text ?? ""
}

export function createSessionPort(context: TuiContext): SessionPort {
  return {
    info: (sessionID) => readSessionInfo(context, sessionID),
    async lastAgentText(sessionID) {
      await context.data.session.message.sync(sessionID).catch(() => {})
      return newestAssistantText(context.data.session.message.list(sessionID) ?? [])
    },
    isSubagent: (sessionID) => context.data.session.get(sessionID)?.parentID !== undefined,
    // Direct children only (a grandchild reports to its own parent); mirrors
    // the built-in notifications plugin.
    hasRunningChild: (sessionID) =>
      context.data.session
        .family(sessionID)
        .some(
          (child) =>
            child !== sessionID &&
            context.data.session.get(child)?.parentID === sessionID &&
            context.data.session.status(child) === "running",
        ),
  }
}
