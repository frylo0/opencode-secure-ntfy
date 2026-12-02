// Push notifications via ntfy (https://ntfy.sh or any self-hosted instance).
//
// Optional capability: only active when the plugin is configured with an
// `ntfy` block containing a topic. The raw block is resolved by the config
// adapter and handed here already normalized: this module only talks to the
// server.

import { randomUUID } from "node:crypto"
import type { NtfyOptions } from "../../domain/options.js"
import {
  capBytes,
  TITLE_ONLY_BODY,
  normalizeMaxMessageBytes,
} from "../../domain/text.js"
import type {
  NtfyAction,
  NtfyMessage,
  NtfyPollResult,
  NtfyPort,
  NtfySendInput,
  NtfySendResult,
} from "../../application/ports.js"

const DEFAULT_SERVER = "https://ntfy.sh"
const PROBE_TIMEOUT_MS = 3000
const SEND_TIMEOUT_MS = 5000
const POLL_TIMEOUT_MS = 10000
const TOPIC_PATTERN = /^[-_A-Za-z0-9]{1,64}$/

/**
 * HTTP header values must be ASCII; Bun's fetch (and some other clients)
 * reject values containing e.g. arrows, emoji, or non-Latin scripts, which
 * session titles regularly do. ntfy understands RFC 2047 encoded words
 * (=?UTF-8?B?...?=), so use them for anything beyond ASCII.
 */
function encodeHeaderValue(value: string): string {
  const text = String(value)
  // \P{ASCII} matches any non-ASCII character (the unicode property escape
  // avoids a control-character range in the pattern).
  if (!/\P{ASCII}/u.test(text)) return text
  return `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`
}

function quoteActionValue(value: string): string {
  const text = String(value).replace(/"/g, "")
  return /[,;]/.test(text) ? `"${text}"` : text
}

/**
 * Fetch with a timeout that covers the whole request: headers AND body. A
 * plain `fetch()` only resolves once headers arrive; clearing the timer
 * then would let a server that stalls mid-body hang the caller forever.
 */
export async function fetchWithTimeout<T>(
  url: string,
  options: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch,
  read: (response: Response) => Promise<T> = async (response) =>
    response as unknown as T,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  // Never keep the process alive just for an in-flight request.
  if (typeof timer.unref === "function") timer.unref()
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(new Error("request timed out")))
  })
  try {
    const work = (async () => {
      const response = await fetchImpl(url, { ...options, signal: controller.signal })
      return await read(response)
    })()
    return await Promise.race([work, aborted])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Read and discard a response body, then return the response. Draining must
 * happen inside the timeout window, or a server that stalls mid-body is left
 * holding the connection open past the deadline instead of being aborted.
 */
async function drainBody(response: Response): Promise<Response> {
  try {
    await response.text()
  } catch {
    // The outcome is already settled by the status code.
  }
  return response
}

export interface CreateNtfyOptions {
  readonly config: NtfyOptions
  readonly replyTopic?: string
  readonly fetchImpl?: typeof fetch
}

export async function createNtfy({
  config,
  replyTopic,
  fetchImpl = fetch,
}: CreateNtfyOptions): Promise<NtfyPort> {
  if (!config.configured) {
    return {
      available: false,
      configured: false,
      reason: "no topic configured",
      send: async () => ({ ok: true, skipped: true }),
      poll: async () => ({ ok: true, skipped: true, messages: [] }),
    }
  }

  const unavailable = (reason: string): NtfyPort => ({
    available: false,
    configured: true,
    reason,
    send: async () => ({ ok: true, skipped: true }),
    poll: async () => ({ ok: true, skipped: true, messages: [] }),
  })

  // Resolution errors (unreadable topic file, missing token variable, bad
  // basic auth, ...) are fatal: ntfy stays disabled instead of falling back.
  if (config.error) return unavailable(config.error)

  const server = String(config.server || DEFAULT_SERVER).replace(/\/+$/, "")
  const topic = String(config.topic)
  // Basic auth wins when configured; otherwise the resolved Bearer token.
  const authorization = config.authorization || null
  const actionsAuthorization = config.actionsAuthorization || authorization
  const maxMessageBytes = normalizeMaxMessageBytes(config.maxMessageBytes)

  if (!/^https?:\/\/.+/.test(server)) {
    return unavailable(`invalid ntfy server URL: ${config.server}`)
  }
  if (!TOPIC_PATTERN.test(topic)) {
    return unavailable(`invalid ntfy topic name: ${topic}`)
  }

  // Replies (button taps and typed messages) are routed to a per-instance
  // reply topic - the configured topic plus a random suffix - so multiple
  // opencode processes sharing the base topic never consume each other's
  // pushes or answers.
  const replyTarget =
    replyTopic != null && TOPIC_PATTERN.test(String(replyTopic))
      ? String(replyTopic)
      : `${topic.slice(0, 64 - 9)}-${randomUUID().replace(/-/g, "").slice(0, 8)}`

  // Probe the server at startup so a typo or an unreachable host is reported
  // immediately instead of failing silently on every attention event.
  try {
    const headers: Record<string, string> = {}
    if (authorization) headers.Authorization = authorization
    const response = await fetchWithTimeout(
      `${server}/v1/health`,
      { headers },
      PROBE_TIMEOUT_MS,
      fetchImpl,
      drainBody,
    )
    if (response.status === 401 || response.status === 403) {
      return unavailable(`ntfy server rejected credentials (HTTP ${response.status})`)
    }
  } catch (err) {
    return unavailable(`ntfy server unreachable (${errorMessage(err)})`)
  }

  /**
   * Serialize action buttons for the Actions header: up to three actions
   * separated by ";", their parameters by ",".
   */
  function buildActionsHeader(actions: readonly NtfyAction[]): string {
    return actions
      .map((action) => {
        const parts = [
          "http",
          quoteActionValue(action.label),
          `${server}/${replyTarget}`,
          `body=${quoteActionValue(action.body)}`,
          "clear=true",
        ]
        if (actionsAuthorization) parts.push(`headers.Authorization=${actionsAuthorization}`)
        return parts.join(", ")
      })
      .join("; ")
  }

  async function send({
    title,
    message,
    priority,
    tags,
    markdown,
    actions,
    click,
  }: NtfySendInput): Promise<NtfySendResult> {
    const headers: Record<string, string> = {}
    // A blank body must never reach ntfy: it would come back as "triggered".
    const body = String(message ?? "").trim() === "" ? TITLE_ONLY_BODY : message
    if (title) headers.Title = encodeHeaderValue(title)
    if (priority) headers.Priority = String(priority)
    if (tags?.length) headers.Tags = tags.join(",")
    if (markdown) headers.Markdown = "yes"
    if (actions?.length) headers.Actions = encodeHeaderValue(buildActionsHeader(actions))
    // Tapping the notification opens this URL (the reply topic's web view,
    // which has a publish box for typed replies).
    if (click) headers.Click = encodeHeaderValue(click)
    if (authorization) headers.Authorization = authorization
    try {
      return await fetchWithTimeout(
        `${server}/${topic}`,
        { method: "POST", headers, body: capBytes(body ?? "", maxMessageBytes) },
        SEND_TIMEOUT_MS,
        fetchImpl,
        async (response) => {
          if (!response.ok) return { ok: false, error: `HTTP ${response.status}` }
          await drainBody(response)
          return { ok: true }
        },
      )
    } catch (err) {
      return { ok: false, error: errorMessage(err) }
    }
  }

  /**
   * Fetch messages published to the reply topic after `since` (a message id
   * or a unix timestamp) and return them in publish order.
   */
  async function poll({ since }: { since?: string | null } = {}): Promise<NtfyPollResult> {
    const headers: Record<string, string> = {}
    if (authorization) headers.Authorization = authorization
    const query = since != null ? `?poll=1&since=${encodeURIComponent(String(since))}` : "?poll=1"
    try {
      return await fetchWithTimeout(
        `${server}/${replyTarget}/json${query}`,
        { headers },
        POLL_TIMEOUT_MS,
        fetchImpl,
        async (response) => {
          if (!response.ok) return { ok: false, error: `HTTP ${response.status}`, messages: [] }
          const messages: NtfyMessage[] = []
          let lastId: string | null = null
          for (const line of (await response.text()).split("\n")) {
            if (!line.trim()) continue
            let event: NtfyMessage
            try {
              event = JSON.parse(line) as NtfyMessage
            } catch {
              continue
            }
            if (event.id) lastId = event.id
            if (event.event === "message") messages.push(event)
          }
          return { ok: true, messages, lastId }
        },
      )
    } catch (err) {
      return { ok: false, error: errorMessage(err), messages: [] }
    }
  }

  return {
    available: true,
    configured: true,
    reason: null,
    /** Web view of the reply topic (used as the notification Click URL). */
    replyUrl: `${server}/${replyTarget}`,
    send,
    poll,
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}
