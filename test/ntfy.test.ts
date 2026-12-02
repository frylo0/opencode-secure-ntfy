import { describe, expect, it } from "vitest"
import { resolveNtfyOptions } from "../src/adapters/infrastructure/config.js"
import { createNtfy } from "../src/adapters/infrastructure/ntfy.js"

interface Call {
  readonly url: string
  readonly init: RequestInit
}

function fakeFetch(
  respond: (url: string) => Response,
): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init: init ?? {} })
    return respond(url)
  }) as typeof fetch
  return { fetchImpl, calls }
}

const env = {}
const config = (raw: Record<string, unknown>) =>
  resolveNtfyOptions({ server: "https://ntfy.example", ...raw }, { env })

describe("createNtfy", () => {
  it("is unavailable without a topic", async () => {
    const ntfy = await createNtfy({ config: resolveNtfyOptions({}, { env }) })
    expect(ntfy.available).toBe(false)
    expect(ntfy.reason).toBe("no topic configured")
  })

  it("disables ntfy on invalid topics", async () => {
    const ntfy = await createNtfy({ config: config({ topic: "bad topic" }) })
    expect(ntfy.available).toBe(false)
    expect(ntfy.reason).toContain("invalid ntfy topic")
  })

  it("disables ntfy when the probe rejects credentials", async () => {
    const { fetchImpl } = fakeFetch(() => new Response("", { status: 401 }))
    const ntfy = await createNtfy({ config: config({ topic: "test" }), fetchImpl })
    expect(ntfy.available).toBe(false)
    expect(ntfy.reason).toContain("rejected credentials")
  })

  it("sends a push with title, priority, tags, actions and auth", async () => {
    const { fetchImpl, calls } = fakeFetch(() => new Response("ok", { status: 200 }))
    const withToken = await createNtfy({
      config: resolveNtfyOptions(
        { server: "https://ntfy.example", topic: "test", tokenEnv: "TOKEN" },
        { env: { TOKEN: "secret" } },
      ),
      replyTopic: "test-reply",
      fetchImpl,
    })

    const result = await withToken.send({
      title: "Hello",
      message: "body",
      priority: "high",
      tags: ["warning"],
      markdown: true,
      actions: [{ label: "Approve", body: "abc123 yes" }],
      click: "https://ntfy.example/test-reply",
    })

    expect(result).toEqual({ ok: true })
    const post = calls.find((call) => call.init.method === "POST")
    expect(post?.url).toBe("https://ntfy.example/test")
    const headers = post?.init.headers as Record<string, string>
    expect(headers.Title).toBe("Hello")
    expect(headers.Priority).toBe("high")
    expect(headers.Tags).toBe("warning")
    expect(headers.Markdown).toBe("yes")
    expect(headers.Authorization).toBe("Bearer secret")
    expect(headers.Actions).toContain("body=abc123 yes")
    expect(headers.Click).toBe("https://ntfy.example/test-reply")
    expect(post?.init.body).toBe("body")
  })

  it("never sends a blank body and encodes non-ASCII headers", async () => {
    const { fetchImpl, calls } = fakeFetch(() => new Response("", { status: 200 }))
    const ntfy = await createNtfy({ config: config({ topic: "test" }), fetchImpl })
    await ntfy.send({ title: "Привет", message: "" })
    const post = calls.find((call) => call.init.method === "POST")
    expect(post?.init.body).toBe("\u200b")
    expect(String((post?.init.headers as Record<string, string>).Title)).toMatch(
      /^=\?UTF-8\?B\?.+\?=$/,
    )
  })

  it("reports a non-2xx publish", async () => {
    const { fetchImpl } = fakeFetch((url) =>
      url.endsWith("/v1/health")
        ? new Response("", { status: 200 })
        : new Response("", { status: 413 }),
    )
    const ntfy = await createNtfy({ config: config({ topic: "test" }), fetchImpl })
    await expect(ntfy.send({ message: "body" })).resolves.toEqual({
      ok: false,
      error: "HTTP 413",
    })
  })

  it("polls the reply topic and advances the cursor", async () => {
    const { fetchImpl, calls } = fakeFetch((url) => {
      if (url.endsWith("/v1/health")) return new Response("", { status: 200 })
      return new Response(
        [
          JSON.stringify({ id: "1", event: "open" }),
          JSON.stringify({ id: "2", event: "message", message: "yes" }),
          "",
        ].join("\n"),
        { status: 200 },
      )
    })
    const ntfy = await createNtfy({
      config: config({ topic: "test" }),
      replyTopic: "test-reply",
      fetchImpl,
    })
    const first = await ntfy.poll({})
    expect(first).toMatchObject({ ok: true, lastId: "2" })
    expect(first.messages).toEqual([{ id: "2", event: "message", message: "yes" }])

    await ntfy.poll({ since: "2" })
    const poll = calls.find((call) => call.url.includes("/json"))
    expect(calls.at(-1)?.url).toBe("https://ntfy.example/test-reply/json?poll=1&since=2")
    expect(poll?.url).toContain("/test-reply/json")
  })
})
