import { describe, expect, it } from "vitest"
import { createPushCoalescer } from "../src/application/coalesce.js"
import type { NtfySendResult } from "../src/application/ports.js"

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve))
}

function harness(maxBytes = 3800, batchMs = 0) {
  const sent: Array<{ title?: string; message?: string; priority?: string | number }> = []
  const results: NtfySendResult[] = []
  let pending: (() => void) | null = null
  const coalescer = createPushCoalescer({
    batchMs,
    maxBytes,
    setTimeoutFn: ((callback: () => void) => {
      pending = callback
      return { unref() {} } as unknown as ReturnType<typeof setTimeout>
    }) as typeof setTimeout,
    clearTimeoutFn: (() => {
      pending = null
    }) as typeof clearTimeout,
    send: async (item) => {
      sent.push(item)
      return { ok: true }
    },
    onSent: (result) => results.push(result),
  })
  return {
    coalescer,
    sent,
    results,
    async fire() {
      const callback = pending
      pending = null
      callback?.()
      await flushMicrotasks()
    },
  }
}

describe("createPushCoalescer", () => {
  it("sends a single push immediately when the batch window is zero", async () => {
    const { coalescer, sent, results } = harness()
    coalescer.push({ title: "S", message: "one", priority: "default" })
    await flushMicrotasks()
    expect(sent[0]).toMatchObject({ title: "S", message: "one", priority: "default" })
    expect(results).toEqual([{ ok: true }])
  })

  it("collapses an identical push sent recently", async () => {
    const { coalescer, sent } = harness()
    coalescer.push({ title: "S", message: "one" })
    await flushMicrotasks()
    coalescer.push({ title: "S", message: "one" })
    await flushMicrotasks()
    expect(sent).toHaveLength(1)
  })

  it("keeps pushes from different sessions apart despite a shared fallback title", async () => {
    const { coalescer, sent } = harness()
    coalescer.push({ title: "opencode", message: "done", lateTitle: { sessionID: "a" } })
    await flushMicrotasks()
    coalescer.push({ title: "opencode", message: "done", lateTitle: { sessionID: "b" } })
    await flushMicrotasks()
    expect(sent).toHaveLength(2)
  })

  it("stacks pushes and keeps the highest priority", async () => {
    const { coalescer, sent, fire } = harness(3800, 5000)
    coalescer.push({ title: "S1", message: "one", priority: "low" })
    coalescer.push({ title: "S2", message: "two", priority: "high" })
    await fire()
    expect(sent[0].title).toBe("S2")
    expect(sent[0].priority).toBe("high")
    expect(sent[0].message).toContain("one")
    expect(sent[0].message).toContain("two")
  })

  it("gives each stacked message a share of the byte budget", async () => {
    const { coalescer, sent, fire } = harness(200, 5000)
    coalescer.push({ title: "S", message: "a".repeat(180) })
    coalescer.push({ title: "S", message: "b".repeat(180) })
    await fire()
    expect(Buffer.byteLength(sent[0].message ?? "", "utf8")).toBeLessThanOrEqual(200)
    expect(sent[0].message).toContain("a")
    expect(sent[0].message).toContain("b")
  })

  it("stops queued pushes", async () => {
    const { coalescer, sent, fire } = harness(3800, 5000)
    coalescer.push({ title: "S", message: "one" })
    coalescer.stop()
    await fire()
    expect(sent).toHaveLength(0)
  })
})
