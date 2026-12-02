import { describe, expect, it, vi } from "vitest"
import { createReplyBroker, type BrokerRequest } from "../src/application/reply-broker.js"
import type { NtfyMessage, NtfyPort, NtfySendInput, ReplyPort } from "../src/application/ports.js"

function makeNtfy(messages: NtfyMessage[] = []) {
  const sent: NtfySendInput[] = []
  const polls: Array<{ since?: string | null }> = []
  const ntfy: NtfyPort = {
    available: true,
    configured: true,
    reason: null,
    send: async (input) => {
      sent.push(input)
      return { ok: true }
    },
    poll: async (input) => {
      polls.push(input)
      return { ok: true, messages, lastId: messages.at(-1)?.id ?? null }
    },
  }
  return { ntfy, sent, polls }
}

function makeReply() {
  return {
    permission: vi.fn(async () => {}),
    answerQuestion: vi.fn(async () => {}),
    rejectQuestion: vi.fn(async () => {}),
  } satisfies ReplyPort
}

function permissionRequest(): BrokerRequest {
  return {
    kind: "permission",
    requestID: "p1",
    sessionID: "s1",
    permission: "bash",
    questions: [],
    fields: [],
    tag: "abc123",
  }
}

function questionRequest(): BrokerRequest {
  return {
    kind: "question",
    requestID: "q1",
    sessionID: "s1",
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
    tag: "def456",
  }
}

async function harness(messages: NtfyMessage[] = []) {
  const { ntfy, sent, polls } = makeNtfy(messages)
  const reply = makeReply()
  const toasts: Array<{ message: string; variant?: string }> = []
  const ticks: Array<() => void> = []
  const broker = createReplyBroker({
    ntfy,
    reply,
    onToast: (message, variant) => toasts.push({ message, variant }),
    getSessionTitle: async () => "Session",
    setIntervalFn: ((callback: () => void) => {
      ticks.push(callback)
      return { unref() {} } as unknown as ReturnType<typeof setInterval>
    }) as typeof setInterval,
    clearIntervalFn: (() => {}) as typeof clearInterval,
  })
  return { broker, reply, sent, polls, toasts, tick: () => ticks.at(-1)!() }
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve))
}

describe("createReplyBroker", () => {
  it("routes a tagged permission button to its request", async () => {
    const { broker, reply, sent, tick } = await harness([
      { id: "1", event: "message", message: "abc123 yes" },
    ])
    broker.track(permissionRequest(), { published: true })
    tick()
    await flushMicrotasks()

    expect(reply.permission).toHaveBeenCalledWith({
      sessionID: "s1",
      requestID: "p1",
      reply: "once",
    })
    expect(sent[0]).toEqual({
      title: "Session",
      message: "Approved bash (once).",
      tags: ["speech_balloon"],
    })
  })

  it("passes a rejection reason through", async () => {
    const { broker, reply, tick } = await harness([
      { id: "1", event: "message", message: "abc123 no: too risky" },
    ])
    broker.track(permissionRequest(), { published: true })
    tick()
    await flushMicrotasks()

    expect(reply.permission).toHaveBeenCalledWith({
      sessionID: "s1",
      requestID: "p1",
      reply: "reject",
      message: "too risky",
    })
  })

  it("answers a question and maps labels back to form values", async () => {
    const { broker, reply, sent, tick } = await harness([
      { id: "1", event: "message", message: "def456 2" },
    ])
    broker.track(questionRequest(), { published: true })
    tick()
    await flushMicrotasks()

    expect(reply.answerQuestion).toHaveBeenCalledWith({
      sessionID: "s1",
      formID: "q1",
      answer: { color: "blue" },
    })
    expect(sent[0].message).toBe("Answered: Blue")
  })

  it("dismisses a question on skip", async () => {
    const { broker, reply, tick } = await harness([
      { id: "1", event: "message", message: "skip" },
    ])
    broker.track(questionRequest(), { published: true })
    tick()
    await flushMicrotasks()
    expect(reply.rejectQuestion).toHaveBeenCalledWith({ sessionID: "s1", formID: "q1" })
  })

  it("tells the phone when a button belongs to no pending request", async () => {
    const { broker, sent, tick } = await harness([
      { id: "1", event: "message", message: "aaaaaa yes" },
    ])
    broker.track(permissionRequest(), { published: true })
    broker.resolve("p1")
    tick()
    await flushMicrotasks()
    expect(sent[0].message).toContain("No pending request matching")
  })

  it("tells the phone when there is nothing to answer", async () => {
    const { broker, sent, tick } = await harness([
      { id: "1", event: "message", message: "hello" },
    ])
    broker.track(permissionRequest(), { published: true })
    broker.resolve("p1")
    tick()
    await flushMicrotasks()
    expect(sent[0].message).toContain("No pending request to answer")
  })

  it("advances the cursor to the last seen message id", async () => {
    const { broker, polls, tick } = await harness([
      { id: "42", event: "message", message: "hello" },
    ])
    broker.track(permissionRequest(), { published: true })
    tick()
    await flushMicrotasks()

    broker.track({ ...permissionRequest(), requestID: "p2" }, { published: true })
    tick()
    await flushMicrotasks()

    expect(polls[0].since).toBeDefined()
    expect(polls[1].since).toBe("42")
  })

  it("keeps a request pending and reports a failed delivery", async () => {
    const { broker, reply, toasts, tick } = await harness([
      { id: "1", event: "message", message: "abc123 yes" },
    ])
    reply.permission.mockRejectedValue(new Error("denied"))
    broker.track(permissionRequest(), { published: true })
    tick()
    await flushMicrotasks()
    expect(toasts.at(-1)).toEqual({
      message: "Notify: reply failed (denied)",
      variant: "error",
    })
  })
})
