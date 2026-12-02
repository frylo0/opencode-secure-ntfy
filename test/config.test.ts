import { describe, expect, it } from "vitest"
import { resolveNtfyOptions } from "../src/adapters/infrastructure/config.js"

const env = { HOME: "/home/u" }

describe("resolveNtfyOptions", () => {
  it("is disabled without a topic", () => {
    const options = resolveNtfyOptions({ server: "https://ntfy.example" }, { env })
    expect(options.configured).toBe(false)
    expect(options.topic).toBe("")
    expect(options.server).toBe("https://ntfy.sh")
  })

  it("applies defaults", () => {
    const options = resolveNtfyOptions({ topic: "test" }, { env })
    expect(options.configured).toBe(true)
    expect(options.server).toBe("https://ntfy.sh")
    expect(options.topic).toBe("test")
    expect(options.click).toBe(true)
    expect(options.maxMessageBytes).toBe(3800)
  })

  it("resolves inline before file before environment", () => {
    const file = resolveNtfyOptions(
      { topicFile: "./topic", topicEnv: "TOPIC" },
      { env: { ...env, TOPIC: "env" }, readFile: () => "file\n" },
    )
    expect(file.topic).toBe("file")

    const fromEnv = resolveNtfyOptions(
      { topicEnv: "TOPIC" },
      { env: { ...env, TOPIC: "env" } },
    )
    expect(fromEnv.topic).toBe("env")

    const inline = resolveNtfyOptions(
      { topic: "inline", topicFile: "./missing", topicEnv: "TOPIC" },
      { env },
    )
    expect(inline.topic).toBe("inline")
  })

  it("disables ntfy on an unreadable or empty file instead of falling back", () => {
    const missing = resolveNtfyOptions(
      { topicFile: "./missing", topicEnv: "TOPIC" },
      {
        env: { ...env, TOPIC: "env" },
        readFile: () => {
          throw Object.assign(new Error("nope"), { code: "ENOENT" })
        },
      },
    )
    expect(missing.topic).toBe("")
    expect(missing.error).toContain("cannot read ntfy topic file")

    const empty = resolveNtfyOptions(
      { topicFile: "./empty", topicEnv: "TOPIC" },
      { env: { ...env, TOPIC: "env" }, readFile: () => "  \n" },
    )
    expect(empty.error).toContain("is empty")
  })

  it("reports a missing token env and accepts a present one", () => {
    const missing = resolveNtfyOptions(
      { topic: "t", tokenEnv: "TOKEN" },
      { env },
    )
    expect(missing.error).toContain("TOKEN")

    const present = resolveNtfyOptions(
      { topic: "t", tokenEnv: "TOKEN" },
      { env: { ...env, TOKEN: "secret" } },
    )
    expect(present.error).toBeNull()
    expect(present.authorization).toBe("Bearer secret")
    expect(present.actionsAuthorization).toBe("Bearer secret")
  })

  it("builds basic auth and lets it win over a token", () => {
    const options = resolveNtfyOptions(
      { topic: "t", basicAuth: "user:pass", tokenEnv: "TOKEN" },
      { env: { ...env, TOKEN: "secret" } },
    )
    expect(options.authorization).toBe(`Basic ${Buffer.from("user:pass").toString("base64")}`)
  })

  it("supports a separate actions token", () => {
    const options = resolveNtfyOptions(
      { topic: "t", basicAuth: "user:pass", actionsTokenEnv: "ACTIONS" },
      { env: { ...env, ACTIONS: "actions" } },
    )
    expect(options.actionsAuthorization).toBe("Bearer actions")
  })

  it("strips trailing slashes from the server", () => {
    const options = resolveNtfyOptions({ topic: "t", server: "https://ntfy.example///" }, { env })
    expect(options.server).toBe("https://ntfy.example")
  })

  it("honours click, priority and maxMessageBytes", () => {
    const options = resolveNtfyOptions(
      { topic: "t", click: false, priority: "urgent", maxMessageBytes: 100 },
      { env },
    )
    expect(options.click).toBe(false)
    expect(options.priority).toBe("urgent")
    expect(options.maxMessageBytes).toBe(100)
  })
})
