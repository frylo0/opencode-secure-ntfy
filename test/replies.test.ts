import { describe, expect, it } from "vitest"
import type { FormFieldShape, PermissionRequest, Question } from "../src/domain/attention.js"
import {
  answersToForm,
  parsePermissionReply,
  parseQuestionReply,
  permissionActions,
  questionActions,
} from "../src/domain/replies.js"

const single: Question = {
  question: "Pick a color",
  header: "Color",
  options: [
    { label: "Red", description: "" },
    { label: "Blue", description: "" },
  ],
  multiple: false,
  custom: true,
}

const multi: Question = { ...single, multiple: true, custom: false }

describe("parsePermissionReply", () => {
  it("maps the documented words", () => {
    expect(parsePermissionReply("yes")).toEqual({ reply: "once" })
    expect(parsePermissionReply("ALWAYS")).toEqual({ reply: "always" })
    expect(parsePermissionReply("no")).toEqual({ reply: "reject" })
    expect(parsePermissionReply("no: too risky")).toEqual({
      reply: "reject",
      message: "too risky",
    })
  })

  it("rejects unknown words", () => {
    expect(parsePermissionReply("maybe")).toBeNull()
    expect(parsePermissionReply("")).toBeNull()
  })
})

describe("parseQuestionReply", () => {
  it("accepts an option number, a label, and custom text", () => {
    expect(parseQuestionReply("2", [single])).toEqual({ answers: [["Blue"]] })
    expect(parseQuestionReply("red", [single])).toEqual({ answers: [["Red"]] })
    expect(parseQuestionReply("use teal", [single])).toEqual({ answers: [["use teal"]] })
  })

  it("accepts + for multi-select and rejects it for single-select", () => {
    expect(parseQuestionReply("1+2", [multi])).toEqual({ answers: [["Red", "Blue"]] })
    expect(parseQuestionReply("1+2", [single])).toBeNull()
  })

  it("dismisses on skip-like words", () => {
    expect(parseQuestionReply("skip", [single])).toEqual({ reject: true })
    expect(parseQuestionReply("dismiss", [single])).toEqual({ reject: true })
  })

  it("answers forms in order, with empty parts skipped", () => {
    const second: Question = { ...single, question: "Second" }
    expect(parseQuestionReply("1,2", [single, second])).toEqual({
      answers: [["Red"], ["Blue"]],
    })
    expect(parseQuestionReply("1,skip", [single, second])).toEqual({
      answers: [["Red"], []],
    })
    expect(parseQuestionReply("1", [single, second])).toBeNull()
  })
})

describe("actions", () => {
  const permission: PermissionRequest = {
    sessionID: "s",
    id: "p",
    permission: "bash",
    patterns: ["rm -rf"],
    always: ["rm -rf"],
  }

  it("offers Always only when the request can be persisted", () => {
    expect(permissionActions(permission, "abc123").map((a) => a.label)).toEqual([
      "Approve once",
      "Always",
      "Reject",
    ])
    expect(
      permissionActions({ ...permission, always: [] }, "abc123").map((a) => a.label),
    ).toEqual(["Approve once", "Reject"])
  })

  it("builds at most three question buttons and none for multi-select", () => {
    const many: Question = {
      ...single,
      options: Array.from({ length: 5 }, (_, i) => ({
        label: `Option number ${i + 1}`,
        description: "",
      })),
    }
    const actions = questionActions([many], "abc123")
    expect(actions).toHaveLength(3)
    expect(actions[0].body).toBe("abc123 1")
    expect(actions[0].label).toBe("Option number 1")
    expect(questionActions([multi], "abc123")).toEqual([])
  })
})

describe("answersToForm", () => {
  const fields: FormFieldShape[] = [
    { key: "color", type: "string", options: [{ label: "Red", value: "red" }] },
    { key: "tags", type: "multiselect", options: [{ label: "A", value: "a" }] },
    { key: "ok", type: "boolean", options: [] },
    { key: "count", type: "integer", options: [] },
    { key: "free", type: "string", options: [] },
  ]

  it("maps labels to values and coerces typed fields", () => {
    expect(
      answersToForm([["Red"], ["A"], ["yes"], ["42"], ["anything"]], fields),
    ).toEqual({
      color: "red",
      tags: ["a"],
      ok: true,
      count: 42,
      free: "anything",
    })
  })
})
