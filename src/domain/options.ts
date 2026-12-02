// Pure option normalization (`options.ntfy.send` and the title/project rules).
//
// Everything here is config-shaped and IO-free: secret files, environment
// variables and the server/topic resolution live in the infrastructure config
// adapter. This module only turns already-read values into the shape the
// notification builders consume.

import { basename } from "node:path"
import type { CompiledRedact, RedactOptions, RedactRule } from "./redact.js"
import { compileRedact } from "./redact.js"
import { normalizeMaxMessageBytes } from "./text.js"

export const FULL_TEXT = "{full}"
const TITLE_SESSION = "{session}"
const TITLE_PROJECT = "{project}"
/** Title shown when the session has none (e.g. a brand-new session). */
export const TITLE_FALLBACK = "opencode"

const DEFAULT_EVENTS = { idle: true, fail: true, question: true, permission: true }
const DEFAULT_PROJECT_INCLUDE = ["*"]

export type TextSpec = string | false
export type TitleSpec = string | false

export interface EventSwitches {
  idle: boolean
  fail: boolean
  question: boolean
  permission: boolean
}

export interface ProjectFilters {
  include: string[]
  exclude: string[]
}

export interface SendOptions {
  texts: {
    question: TextSpec
    permission: TextSpec
    idle: TextSpec
    fail: TextSpec
  }
  btns: {
    question: boolean
    permission: boolean
  }
  title: TitleSpec
  events: EventSwitches
  redact: { rules: RedactRule[] }
  projects: ProjectFilters
}

/** The whole normalized `options.ntfy` block. */
export interface NtfyOptions {
  configured: boolean
  error: string | null
  server: string
  topic: string
  authorization: string | null
  actionsAuthorization: string | null
  maxMessageBytes: number
  priority: string | number | undefined
  click: boolean
  send: SendOptions
  warnings: string[]
}

export interface SessionInfo {
  readonly title: string
  readonly directory: string
  readonly found: boolean
}

export function hasOwn(object: unknown, key: string): boolean {
  return typeof object === "object" && object !== null && Object.prototype.hasOwnProperty.call(object, key)
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** A `*Text` value: `false` (empty), the literal `{full}`, or a static string. */
function resolveTextValue(rawSend: Record<string, unknown>, name: string): TextSpec {
  if (!hasOwn(rawSend, name)) return FULL_TEXT
  const value = rawSend[name]
  if (value === false || value == null) return false
  return String(value)
}

/** A `*Btns` value; enabled unless explicitly `false`. */
function resolveBtnsValue(rawSend: Record<string, unknown>, name: string): boolean {
  return hasOwn(rawSend, name) ? rawSend[name] !== false : true
}

function resolveTitleValue(rawSend: Record<string, unknown>): TitleSpec {
  if (!hasOwn(rawSend, "title")) return TITLE_SESSION
  const value = rawSend.title
  if (value === false) return false
  if (value == null) return TITLE_SESSION
  return String(value)
}

function resolveEvents(rawEvents: unknown): EventSwitches {
  const events: EventSwitches = { ...DEFAULT_EVENTS }
  if (isRecord(rawEvents)) {
    for (const key of Object.keys(DEFAULT_EVENTS) as Array<keyof EventSwitches>) {
      if (hasOwn(rawEvents, key)) events[key] = rawEvents[key] !== false
    }
  }
  return events
}

function globList(value: unknown, fallback: string[]): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value === "string") return [value]
  return fallback
}

function resolveProjects(rawProjects: unknown): ProjectFilters {
  const input = isRecord(rawProjects) ? rawProjects : {}
  return {
    include: globList(input.include, DEFAULT_PROJECT_INCLUDE),
    exclude: globList(input.exclude, []),
  }
}

/**
 * Resolve the `send` sub-block. Returns the normalized options plus the
 * non-fatal warnings produced while compiling redaction rules.
 */
export function resolveSend(rawSend: unknown = {}): {
  send: SendOptions
  warnings: string[]
} {
  const input = isRecord(rawSend) ? rawSend : {}
  const redact: CompiledRedact = compileRedact(input.redact)
  return {
    send: {
      texts: {
        question: resolveTextValue(input, "questionText"),
        permission: resolveTextValue(input, "permissionText"),
        idle: resolveTextValue(input, "idleText"),
        fail: resolveTextValue(input, "failText"),
      },
      btns: {
        question: resolveBtnsValue(input, "questionBtns"),
        permission: resolveBtnsValue(input, "permissionBtns"),
      },
      title: resolveTitleValue(input),
      events: resolveEvents(input.events),
      redact: { rules: redact.rules },
      projects: resolveProjects(input.projects),
    },
    warnings: redact.warnings,
  }
}

/** Resolve a `*Text` value against the event's `{full}` content. */
export function resolveText(spec: TextSpec | null | undefined, full: unknown): string {
  if (spec === false || spec === undefined || spec === null) return ""
  if (spec === FULL_TEXT) return String(full ?? "")
  return String(spec)
}

/** Basename of an absolute directory, `""` when there is nothing usable. */
export function projectName(directory: string | undefined): string {
  const value = String(directory ?? "").trim()
  if (!value) return ""
  const name = basename(value)
  return name === "/" || name === "." ? "" : name
}

/**
 * True when the title is derived from the session, so it may not exist yet
 * (OpenCode generates a new session's title asynchronously) and is worth
 * re-resolving before publishing. A literal title or `false` never is.
 */
export function titleUsesSession(spec: TitleSpec | null | undefined): boolean {
  return spec === TITLE_SESSION || spec === TITLE_PROJECT || spec === undefined || spec === null
}

/**
 * Resolve the push title. `{session}` is the session title with `opencode` as
 * the fallback; `{project}` puts the session directory's basename in front of
 * the same chain.
 */
export function resolveNotificationTitle(
  spec: TitleSpec | null | undefined,
  session: { sessionTitle?: string; directory?: string } = {},
): string {
  if (spec === false) return ""
  const fallback = String(session.sessionTitle || TITLE_FALLBACK)
  if (spec === TITLE_SESSION || spec === undefined || spec === null) return fallback
  if (spec === TITLE_PROJECT) return String(projectName(session.directory) || fallback)
  return String(spec)
}

const globCache = new Map<string, RegExp>()

function globToRegExp(glob: string): RegExp {
  const cached = globCache.get(glob)
  if (cached) return cached
  const source = String(glob)
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
  const pattern = new RegExp(`^${source}$`)
  globCache.set(glob, pattern)
  return pattern
}

function matches(patterns: readonly string[], value: string): boolean {
  return patterns.some((glob) => globToRegExp(glob).test(value))
}

/**
 * `allowed = matches(include) && !matches(exclude)`, matched against the
 * session's absolute directory. An unknown location is never filtered out.
 */
export function allowProject(projects: ProjectFilters | undefined, directory: string | undefined): boolean {
  const value = String(directory ?? "")
  if (!value) return true
  if (!matches(projects?.include ?? DEFAULT_PROJECT_INCLUDE, value)) return false
  return !matches(projects?.exclude ?? [], value)
}

export function normalizeMaxBytes(value: unknown): number {
  return normalizeMaxMessageBytes(value)
}

export type { RedactOptions }
