import { describe, expect, it } from "vitest"
import { toPermissionRequest, toQuestionRequest } from "../src/adapters/opencode/events.js"

describe("toQuestionRequest", () => {
  it("flattens fields into questions and keeps the reply shape", () => {
    const request = toQuestionRequest({
      id: "f1",
      sessionID: "s1",
      fields: [
        {
          key: "color",
          type: "string",
          title: "Color",
          description: "Pick a color",
          options: [
            { label: "Red", value: "red", description: "warm" },
            { label: "Blue", value: "blue" },
          ],
          custom: false,
        },
        {
          key: "tags",
          type: "multiselect",
          title: "Tags",
          options: [{ label: "A", value: "a" }],
        },
      ],
    })

    expect(request.sessionID).toBe("s1")
    expect(request.questions).toEqual([
      {
        question: "Pick a color",
        header: "Color",
        options: [
          { label: "Red", description: "warm" },
          { label: "Blue", description: "" },
        ],
        multiple: false,
        custom: false,
      },
      {
        question: "Tags",
        header: "Tags",
        options: [{ label: "A", description: "" }],
        multiple: true,
        custom: true,
      },
    ])
    expect(request.fields).toEqual([
      {
        key: "color",
        type: "string",
        options: [
          { label: "Red", value: "red" },
          { label: "Blue", value: "blue" },
        ],
      },
      { key: "tags", type: "multiselect", options: [{ label: "A", value: "a" }] },
    ])
  })
})

describe("toPermissionRequest", () => {
  it("renames the V2 fields to the V1 vocabulary", () => {
    expect(
      toPermissionRequest({
        id: "p1",
        sessionID: "s1",
        action: "bash",
        resources: ["rm -rf"],
        save: ["rm -rf"],
      }),
    ).toEqual({
      sessionID: "s1",
      id: "p1",
      permission: "bash",
      patterns: ["rm -rf"],
      always: ["rm -rf"],
    })
  })
})
