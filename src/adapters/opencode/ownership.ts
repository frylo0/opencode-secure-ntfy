// Cross-instance ownership adapters over the TUI store and router.

import type { OwnershipState } from "../../application/ports.js"
import { createOwnership, type Ownership } from "../../application/ownership.js"
import type { TuiContext } from "./context.js"

// Root session this TUI instance is showing, or undefined (home screen, a
// plugin page). This is the only per-instance view state: the session-tab
// list is persisted per launch directory and shared by every instance.
export function displayedSession(context: TuiContext): string | undefined {
  const route = context.ui?.router?.current?.()
  if (route?.type !== "session" || !route.sessionID) return undefined
  return context.data.session.root(route.sessionID)
}

// Session ownership across the TUI instances sharing the server, or null
// when this host has no shared storage (ownership then falls through).
export function createInstanceOwnership(context: TuiContext): Ownership | null {
  if (typeof context.storage?.store !== "function") return null
  const initial: OwnershipState = { instances: {}, viewers: {} }
  return createOwnership({
    root: (sessionID) => context.data.session.root(sessionID),
    current: () => displayedSession(context),
    store: context.storage.store("instances", { initial }),
  })
}
