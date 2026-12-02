import { describe, expect, it } from "vitest"
import { applyRedact, compileRedact, parsePatternKey } from "../src/domain/redact.js"

describe("parsePatternKey", () => {
  it("parses source and flags, including escaped slashes", () => {
    expect(parsePatternKey("/abc/i")).toEqual({ source: "abc", flags: "i" })
    expect(parsePatternKey("/a\\/b/")).toEqual({ source: "a\\/b", flags: "" })
  })

  it("rejects malformed keys", () => {
    expect(parsePatternKey("abc").error).toBeDefined()
    expect(parsePatternKey("//").error).toBeDefined()
    expect(parsePatternKey("/abc/y").error).toContain("unsupported")
    expect(parsePatternKey("/abc/z").error).toContain("unknown")
  })
})

describe("compileRedact", () => {
  it("applies presets before patterns, in insertion order", () => {
    const { rules, warnings } = compileRedact({
      presets: { tokens: "[token]" },
      patterns: { "/sk-[A-Za-z0-9]+/": "[key]" },
    })
    expect(warnings).toEqual([])
    expect(applyRedact("Bearer abc sk-abcdefghijklmnop", rules)).toBe("[token] [token]")
  })

  it("keeps $ literal in preset replacements and expands it in patterns", () => {
    const presets = compileRedact({ presets: { emails: "$&!" } })
    expect(applyRedact("user@example.com", presets.rules)).toBe("$&!")
    const patterns = compileRedact({ patterns: { "/(a)(b)/": "$2$1" } })
    expect(applyRedact("ab", patterns.rules)).toBe("ba")
  })

  it("warns and skips unknown presets and invalid patterns", () => {
    const { rules, warnings } = compileRedact({
      presets: { nope: "[x]" },
      patterns: { "no-slashes": "[x]", "/[/": "[x]", "/ok/": "[y]" },
    })
    expect(warnings).toHaveLength(3)
    expect(applyRedact("ok", rules)).toBe("[y]")
  })

  it("does nothing without rules", () => {
    expect(applyRedact("text", undefined)).toBe("text")
    expect(applyRedact("", [])).toBe("")
  })
})
