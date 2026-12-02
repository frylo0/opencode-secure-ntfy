import { describe, expect, it } from "vitest"
import {
  FULL_TEXT,
  TITLE_FALLBACK,
  allowProject,
  projectName,
  resolveNotificationTitle,
  resolveSend,
  resolveText,
  titleUsesSession,
} from "../src/domain/options.js"

describe("texts", () => {
  it("defaults every text to {full}", () => {
    const { send } = resolveSend({})
    expect(send.texts).toEqual({
      question: FULL_TEXT,
      permission: FULL_TEXT,
      idle: FULL_TEXT,
      fail: FULL_TEXT,
    })
  })

  it("accepts a literal string and false", () => {
    const { send } = resolveSend({ idleText: "done", failText: false })
    expect(send.texts.idle).toBe("done")
    expect(send.texts.fail).toBe(false)
  })

  it("resolves {full} and drops false", () => {
    expect(resolveText(FULL_TEXT, "content")).toBe("content")
    expect(resolveText(false, "content")).toBe("")
    expect(resolveText("literal", "content")).toBe("literal")
  })
})

describe("buttons and events", () => {
  it("enables buttons by default and disables them on false", () => {
    expect(resolveSend({}).send.btns).toEqual({ question: true, permission: true })
    expect(resolveSend({ questionBtns: false }).send.btns).toEqual({
      question: false,
      permission: true,
    })
  })

  it("enables every event by default and treats false as the only off switch", () => {
    expect(resolveSend({}).send.events).toEqual({
      idle: true,
      fail: true,
      question: true,
      permission: true,
    })
    expect(resolveSend({ events: { idle: false, fail: 0 } }).send.events).toEqual({
      idle: false,
      fail: true,
      question: true,
      permission: true,
    })
  })
})

describe("title", () => {
  it("falls back through the documented chain", () => {
    expect(resolveNotificationTitle("{session}", { sessionTitle: "S" })).toBe("S")
    expect(resolveNotificationTitle("{session}", {})).toBe(TITLE_FALLBACK)
    expect(resolveNotificationTitle("{project}", { sessionTitle: "S", directory: "/a/b" })).toBe("b")
    expect(
      resolveNotificationTitle("{project}", { sessionTitle: "S", directory: "/" }),
    ).toBe("S")
    expect(resolveNotificationTitle("literal", {})).toBe("literal")
    expect(resolveNotificationTitle(false, {})).toBe("")
  })

  it("knows which titles depend on the session", () => {
    expect(titleUsesSession("{session}")).toBe(true)
    expect(titleUsesSession("{project}")).toBe(true)
    expect(titleUsesSession(undefined)).toBe(true)
    expect(titleUsesSession("literal")).toBe(false)
    expect(titleUsesSession(false)).toBe(false)
  })

  it("derives the project basename", () => {
    expect(projectName("/home/u/Code/work/proj/")).toBe("proj")
    expect(projectName("/")).toBe("")
    expect(projectName(".")).toBe("")
    expect(projectName("")).toBe("")
  })
})

describe("projects", () => {
  it("matches include and lets exclude win", () => {
    const projects = { include: ["*/work/*"], exclude: ["*/work/secrets"] }
    expect(allowProject(projects, "/home/u/work/app")).toBe(true)
    expect(allowProject(projects, "/home/u/work/secrets")).toBe(false)
    expect(allowProject(projects, "/home/u/personal/app")).toBe(false)
  })

  it("never filters an unknown location", () => {
    expect(allowProject({ include: [], exclude: ["*"] }, "")).toBe(true)
  })
})
