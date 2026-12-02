import { describe, expect, it, vi } from "vitest"
import { resolveNtfyOptions } from "../src/adapters/infrastructure/config.js"
import type {
  NtfyPort,
  NtfySendInput,
  ReplyPort,
  SessionPort,
} from "../src/application/ports.js"
import type { PushItem, PushCoalescer } from "../src/application/coalesce.js"
import { createNotifier, type NotifierDeps } from "../src/application/notifier.js"
import type { AttentionEvent, PermissionRequest, QuestionRequest } from "../src/domain/attention.js"

const permission: PermissionRequest = {
  sessionID: "s1",
  id: "p1",
  permission: "bash",
  patterns: ["rm -rf build"],
  always: ["rm -rf build"],
}

const question: QuestionRequest = {
  sessionID: "s1",
  id: "q1",
  questions: [
    {
      question: "Pick a color",
      header: "Color",
      options: [
        { label: "Red", description: "" },
        { label: "Blue", description: "" },
      ],
      multiple: false,
      custom: true,
    },
  ],
  fields: [
    {
      key: "color",
      type: "string",
      options: [
        { label: "Red", value: "red" },
        { label: "Blue", value: "blue" },
      ],
    },
  ],
}

function makeNtfy(): NtfyPort & { sent: NtfySendInput[] } {
  const sent: NtfySendInput[] = []
  return {
    available: true,
    configured: true,
    reason: null,
    replyUrl: "https://ntfy.example/reply",
    sent,
    send: async (input) => {
      sent.push(input)
      return { ok: true }
    },
    poll: async () => ({ ok: true, messages: [] }),
  }
}

function makeSessions(overrides: Partial<SessionPort> = {}): SessionPort {
  return {
    info: async () => ({ title: "My session", directory: "/home/u/proj", found: true }),
    lastAgentText: async () => "agent answer",
    isSubagent: () => false,
    hasRunningChild: () => false,
    ...overrides,
  }
}

function makeReply(): ReplyPort {
  return {
    permission: async () => {},
    answerQuestion: async () => {},
    rejectQuestion: async () => {},
  }
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve))
}

interface HarnessOptions {
  send?: Record<string, unknown>
  ntfy?: NtfyPort
  sessions?: Partial<SessionPort>
  ownsSession?: (sessionID: string) => boolean | undefined
  notifier?: Partial<NotifierDeps>
}

function harness({
  send = {},
  ntfy = makeNtfy(),
  sessions = {},
  ownsSession,
  notifier = {},
}: HarnessOptions = {}) {
  const queued: PushItem[] = []
  const toasts: Array<{ message: string; variant?: string }> = []
  const fakeCoalescer: PushCoalescer = {
    push: (item) => {
      queued.push(item)
    },
    flush: async () => {},
    stop: () => {},
  }
  const instance = createNotifier({
    options: resolveNtfyOptions({ topic: "test", send }),
    ntfy,
    sessions: makeSessions(sessions),
    reply: makeReply(),
    toast: (message, variant) => toasts.push({ message, variant }),
    createCoalescer: () => fakeCoalescer,
    requestGraceMs: 0,
    debounceMs: 0,
    ...(ownsSession ? { ownsSession } : {}),
    ...notifier,
  })
  return { instance, queued, toasts, ntfy }
}

function idle(sessionID = "s1"): AttentionEvent {
  return { kind: "idle", sessionID }
}

describe("idle and failure pushes", () => {
  it("pushes the agent's last message when a busy session completes", async () => {
    const { instance, queued } = harness()
    instance.busy("s1")
    await instance.attention(idle())
    expect(queued).toEqual([
      {
        title: "My session",
        message: "agent answer",
        priority: "default",
        tags: ["white_check_mark"],
        markdown: true,
      },
    ])
    instance.dispose()
  })

  it("ignores a completion for a session that never went busy", async () => {
    const { instance, queued } = harness()
    await instance.attention(idle())
    expect(queued).toEqual([])
  })

  it("pushes a failure even without a busy cycle", async () => {
    const { instance, queued } = harness()
    await instance.attention({ kind: "fail", sessionID: "s1", error: "boom" })
    expect(queued[0]).toMatchObject({
      message: "Session failed: boom",
      priority: "high",
      tags: ["x"],
    })
  })

  it("falls back to a plain failure message", async () => {
    const { instance, queued } = harness()
    await instance.attention({ kind: "fail", sessionID: "s1", error: "" })
    expect(queued[0].message).toBe("Session failed")
  })

  it("does nothing when the event switch is off", async () => {
    const { instance, queued } = harness({ send: { events: { idle: false } } })
    instance.busy("s1")
    await instance.attention(idle())
    expect(queued).toEqual([])
  })

  it("does nothing for a subagent", async () => {
    const { instance, queued } = harness({ sessions: { isSubagent: () => true } })
    instance.busy("s1")
    await instance.attention(idle())
    expect(queued).toEqual([])
  })

  it("does nothing while a direct child is still running", async () => {
    const { instance, queued } = harness({ sessions: { hasRunningChild: () => true } })
    instance.busy("s1")
    await instance.attention(idle())
    expect(queued).toEqual([])
  })

  it("does not signal a session another instance owns", async () => {
    const { instance, queued } = harness({ ownsSession: () => false })
    instance.busy("s1")
    await instance.attention(idle())
    expect(queued).toEqual([])
  })

  it("skips the push when both title and body are empty", async () => {
    const { instance, queued } = harness({ send: { title: false, idleText: false } })
    instance.busy("s1")
    await instance.attention(idle())
    expect(queued).toEqual([])
  })

  it("redacts the title and body before publishing", async () => {
    const { instance, queued } = harness({
      send: { redact: { presets: { tokens: "[token]" } } },
      sessions: {
        lastAgentText: async () => "Bearer abcdefghijklmnop",
        info: async () => ({
          title: "sk-abcdefghijklmnop",
          directory: "/home/u/proj",
          found: true,
        }),
      },
    })
    instance.busy("s1")
    await instance.attention(idle())
    expect(queued[0].title).toBe("[token]")
    expect(queued[0].message).toBe("[token]")
  })
})

describe("answerable pushes", () => {
  it("tracks a permission request and publishes buttons plus click", async () => {
    const ntfy = makeNtfy()
    const { instance } = harness({ ntfy })
    await instance.attention({
      kind: "permission",
      sessionID: "s1",
      request: permission,
    })
    expect(ntfy.sent).toHaveLength(1)
    const push = ntfy.sent[0]
    expect(push.title).toBe("My session")
    expect(push.message).toContain("Permission requested: bash")
    expect(push.priority).toBe("high")
    expect(push.click).toBe("https://ntfy.example/reply")
    expect(push.actions?.map((action) => action.label)).toEqual([
      "Approve once",
      "Always",
      "Reject",
    ])
    instance.dispose()
  })

  it("builds a question push with real option labels", async () => {
    const ntfy = makeNtfy()
    const { instance } = harness({ ntfy })
    await instance.attention({
      kind: "question",
      sessionID: "s1",
      request: question,
    })
    expect(ntfy.sent[0].actions?.map((action) => action.label)).toEqual(["Red", "Blue"])
    expect(ntfy.sent[0].message).toContain("Pick a color")
    instance.dispose()
  })

  it("reports a failed publish and stops tracking the request", async () => {
    const ntfy = makeNtfy()
    ntfy.send = async () => ({ ok: false, error: "HTTP 500" })
    const { instance, toasts } = harness({ ntfy })
    await instance.attention({
      kind: "permission",
      sessionID: "s1",
      request: permission,
    })
    expect(toasts.at(-1)).toEqual({
      message: "Notify: ntfy push failed (HTTP 500)",
      variant: "error",
    })
    instance.dispose()
  })
})

describe("request grace window", () => {
  it("cancels a signal when the request is answered first", async () => {
    const ntfy = makeNtfy()
    const clear = vi.fn()
    const { instance } = harness({
      ntfy,
      notifier: {
        requestGraceMs: 1500,
        setTimeoutFn: ((callback: () => void) => {
          return { callback, unref() {} } as unknown as ReturnType<typeof setTimeout>
        }) as typeof setTimeout,
        clearTimeoutFn: clear as typeof clearTimeout,
      },
    })
    await instance.attention({
      kind: "permission",
      sessionID: "s1",
      request: permission,
    })
    instance.settle("p1")
    expect(clear).toHaveBeenCalled()
    expect(ntfy.sent).toHaveLength(0)
    instance.dispose()
  })

  it("signals when the grace window elapses", async () => {
    const ntfy = makeNtfy()
    let fire: (() => void) | null = null
    const { instance } = harness({
      ntfy,
      notifier: {
        requestGraceMs: 1500,
        setTimeoutFn: ((callback: () => void) => {
          fire = callback
          return { unref() {} } as unknown as ReturnType<typeof setTimeout>
        }) as typeof setTimeout,
      },
    })
    await instance.attention({
      kind: "permission",
      sessionID: "s1",
      request: permission,
    })
    fire!()
    await flushMicrotasks()
    expect(ntfy.sent).toHaveLength(1)
    instance.dispose()
  })
})

describe("unavailable ntfy", () => {
  it("is inactive, warns, and never pushes", async () => {
    const ntfy: NtfyPort = {
      available: false,
      configured: true,
      reason: "server unreachable",
      send: async () => ({ ok: true, skipped: true }),
      poll: async () => ({ ok: true, skipped: true, messages: [] }),
    }
    const { instance, queued, toasts } = harness({ ntfy })
    expect(instance.active).toBe(false)
    instance.busy("s1")
    await instance.attention(idle())
    expect(queued).toEqual([])
    expect(toasts[0]).toEqual({
      message: "Notify: ntfy push disabled (server unreachable)",
      variant: "warning",
    })
  })
})
