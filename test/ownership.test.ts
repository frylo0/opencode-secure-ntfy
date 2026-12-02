import { describe, expect, it } from "vitest"
import { createOwnership, processAlive } from "../src/application/ownership.js"
import type { OwnershipState } from "../src/application/ports.js"

interface HarnessOptions {
  id?: string
  current?: string | undefined
  alive?: (key: string) => boolean
  state?: OwnershipState
}

function harness({
  id = "1",
  current,
  alive = () => true,
  state = { instances: {}, viewers: {} },
}: HarnessOptions = {}) {
  const updates: OwnershipState[] = []
  let tick: (() => void) | null = null
  const ownership = createOwnership({
    root: (sessionID) => sessionID,
    current: () => current,
    store: [
      state,
      async (mutation) => {
        mutation(state)
        updates.push(structuredClone(state))
      },
    ],
    id,
    isAlive: alive,
    setIntervalFn: ((fn: () => void) => {
      tick = fn
      return { unref() {} } as unknown as ReturnType<typeof setInterval>
    }) as typeof setInterval,
    clearIntervalFn: (() => {}) as typeof clearInterval,
  })
  return { ownership, state, updates, tick: () => tick?.() }
}

describe("createOwnership", () => {
  it("owns the session it displays", () => {
    const { ownership } = harness({ current: "s1" })
    expect(ownership.owns("s1")).toBe(true)
  })

  it("leaves a session another live instance displays alone", () => {
    const { ownership } = harness({
      id: "1",
      current: undefined,
      state: { instances: { "2": { session: "s1" } }, viewers: {} },
    })
    expect(ownership.owns("s1")).toBe(false)
  })

  it("prefers the last live viewer", () => {
    const { ownership } = harness({
      id: "1",
      state: { instances: { "2": { session: null } }, viewers: { s1: "2" } },
    })
    expect(ownership.owns("s1")).toBe(false)
  })

  it("elects the lowest live id when nobody has shown the session", () => {
    const { ownership: first } = harness({
      id: "1",
      state: { instances: { "1": { session: null }, "3": { session: null } }, viewers: {} },
    })
    expect(first.owns("s1")).toBe(true)

    const { ownership: second } = harness({
      id: "3",
      state: { instances: { "1": { session: null }, "2": { session: null } }, viewers: {} },
    })
    expect(second.owns("s1")).toBe(false)
  })

  it("does not claim when asked not to", () => {
    const { ownership } = harness({ id: "1" })
    expect(ownership.owns("s1", { claim: false })).toBe(false)
  })

  it("prunes dead instances", () => {
    const { ownership, state } = harness({
      id: "1",
      alive: (key) => key === "1",
      state: { instances: { "1": { session: null }, "2": { session: "s1" } }, viewers: { s1: "2" } },
    })
    expect(ownership.owns("s1")).toBe(true)
    expect(state.instances["2"]).toBeUndefined()
    expect(state.viewers["s1"]).toBeUndefined()
  })
})

describe("processAlive", () => {
  it("recognises the current process and rejects nonsense", () => {
    expect(processAlive(process.pid)).toBe(true)
    expect(processAlive(-1)).toBe(false)
    expect(processAlive(Number.NaN)).toBe(false)
  })
})
