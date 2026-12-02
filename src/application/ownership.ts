// Cross-instance session ownership for the V2 shared server.
//
// Every TUI instance receives every event, so exactly one of them should
// signal a given session. Neither the project directory nor the session-tab
// list can decide this: several terminal tabs commonly share one launch
// directory, and session tabs are persisted per launch directory and
// live-synced across every instance, so all of them see the same tab strip.
// What is per instance is the route - the session it is actually showing.
//
// Each instance therefore publishes its displayed root session to a store
// shared by all instances, keyed by process id, and remembers the last
// instance that displayed each session. A session is owned by, in order:
//
//   1. the instance displaying it (read live from its own route);
//   2. nobody else, when another live instance displays it;
//   3. the live instance that displayed it last;
//   4. otherwise exactly one live instance, the one with the lowest id.
//
// Liveness is a signal-0 probe of the process id, so instances that crashed
// without cleaning up stop counting immediately and are pruned on the next
// write.

import type { OwnershipState, OwnershipStore } from "./ports.js"

const PUBLISH_INTERVAL_MS = 1000

export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    return (error as NodeJS.ErrnoException | undefined)?.code === "EPERM"
  }
}

function byId(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true })
}

export interface OwnershipOptions {
  /** Maps a session (or subagent) id to its root session id. */
  readonly root: (sessionID: string) => string
  /** Root session id this instance displays, or undefined. */
  readonly current: () => string | undefined
  /** A live-synced shared store. */
  readonly store: OwnershipStore
  readonly id?: string
  readonly isAlive?: (key: string) => boolean
  readonly setIntervalFn?: typeof setInterval
  readonly clearIntervalFn?: typeof clearInterval
  readonly intervalMs?: number
}

export interface Ownership {
  owns(sessionID: string, options?: { claim?: boolean }): boolean
  publish(): void
  dispose(): Promise<void> | void
}

export function createOwnership({
  root,
  current,
  store,
  id = String(process.pid),
  isAlive = (key) => processAlive(Number(key)),
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  intervalMs = PUBLISH_INTERVAL_MS,
}: OwnershipOptions): Ownership {
  const [state, update] = store
  // `undefined` means "never published": the first publish always writes,
  // which also registers this instance.
  let published: string | null | undefined
  let disposed = false

  function live(key: string): boolean {
    return key === id || isAlive(key)
  }

  // Drop instances (and the sessions they last viewed) whose process is
  // gone, so a crashed TUI never keeps ownership of a session.
  function prune(draft: OwnershipState): void {
    draft.instances ??= {}
    draft.viewers ??= {}
    for (const key of Object.keys(draft.instances)) {
      if (!live(key)) delete draft.instances[key]
    }
    for (const [session, viewer] of Object.entries(draft.viewers)) {
      if (!draft.instances[viewer] && viewer !== id) delete draft.viewers[session]
    }
  }

  function publish(): void {
    if (disposed) return
    const session = current() ?? null
    if (session === published) return
    published = session
    update((draft) => {
      prune(draft)
      draft.instances[id] = { session }
      if (session) draft.viewers[session] = id
    }).catch(() => {
      // Retry on the next tick.
      if (published === session) published = undefined
    })
  }

  // `claim: false` skips the last-resort election: an instance that neither
  // displays nor last viewed the session does not own it.
  function owns(sessionID: string, { claim = true }: { claim?: boolean } = {}): boolean {
    const target = root(sessionID)
    if (current() === target) return true

    const instances = state.instances ?? {}
    const alive = Object.keys(instances).filter(live)
    if (alive.some((key) => key !== id && instances[key]?.session === target)) return false

    const viewer = state.viewers?.[target]
    if (viewer !== undefined && live(viewer)) return viewer === id

    if (!claim) return false
    const [leader] = [...new Set([...alive, id])].sort(byId)
    return leader === id
  }

  publish()
  const timer = setIntervalFn(publish, intervalMs)
  if (typeof timer.unref === "function") timer.unref()

  function dispose(): Promise<void> | void {
    disposed = true
    clearIntervalFn(timer)
    return update((draft) => {
      prune(draft)
      delete draft.instances[id]
      for (const [session, viewer] of Object.entries(draft.viewers)) {
        if (viewer === id) delete draft.viewers[session]
      }
    }).catch(() => {})
  }

  return { owns, publish, dispose }
}
