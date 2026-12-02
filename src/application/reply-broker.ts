// Reply channel for ntfy pushes: answer questions and permission prompts
// from the phone by publishing a short message to the ntfy topic.
//
// The broker tracks requests that were pushed to ntfy, polls the topic for
// replies while any are pending, parses them, and forwards them through the
// reply port. Everything is best effort: parse failures and unknown requests
// are answered with a short confirmation message on the topic so the phone
// gets feedback.
//
// Routing: every answerable push gets a short random tag, and its buttons
// post "tag reply" - so a button tap always answers the request it was built
// for, even when newer requests are pending. Typed replies carry no tag and
// apply to the most recently published pending request.

import type { FormFieldShape, Question } from "../domain/attention.js"
import {
  answersToForm,
  parsePermissionReply,
  parseQuestionReply,
  REPLY_TAG_PATTERN,
} from "../domain/replies.js"
import { questionHint } from "../domain/messages.js"
import type { NtfyPort } from "./ports.js"
import type { ReplyPort, ToastPort } from "./ports.js"

const POLL_INTERVAL_MS = 5000
const PENDING_TTL_MS = 10 * 60 * 1000
// Keep polling briefly after the last request settles so a reply from the
// phone still gets a "no pending request" notice instead of silence.
const STOP_GRACE_MS = 60 * 1000

export interface BrokerRequest {
  readonly kind: "permission" | "question"
  readonly requestID: string
  readonly sessionID: string
  readonly permission?: string
  readonly questions: readonly Question[]
  readonly fields: readonly FormFieldShape[]
  readonly tag: string
}

interface TrackedRequest {
  kind: "permission" | "question"
  requestID: string
  sessionID: string
  permission: string
  questions: readonly Question[]
  fields: readonly FormFieldShape[]
  tag: string
  trackedAt: number
  published: boolean
  publishedSeq: number
}

function answerSummary(questions: readonly Question[], answers: readonly string[][]): string {
  return questions.map((_question, i) => answers[i]?.join(", ") || "(skipped)").join(" | ")
}

export interface ReplyBrokerOptions {
  readonly ntfy: NtfyPort
  readonly reply: ReplyPort
  readonly onToast?: ToastPort
  readonly now?: () => number
  readonly setIntervalFn?: typeof setInterval
  readonly clearIntervalFn?: typeof clearInterval
  /** Resolves the title of a session for confirmation pushes; best effort. */
  readonly getSessionTitle?: (sessionID: string) => Promise<string>
}

export interface ReplyBroker {
  /** Register a request before publishing it. */
  track(request: BrokerRequest, options?: { published?: boolean }): void
  /** Confirm a pre-registered request's publish succeeded. */
  markPublished(requestID: string): void
  /** Drop a request that was answered or dismissed elsewhere. */
  resolve(requestID: string | undefined): void
  /** Drop all requests of a session (it went busy, so they are settled). */
  clearSession(sessionID: string): void
  stop(): void
}

export function createReplyBroker({
  ntfy,
  reply,
  onToast = () => {},
  now = Date.now,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  getSessionTitle = async () => "",
}: ReplyBrokerOptions): ReplyBroker {
  const pending: TrackedRequest[] = []
  let since: string | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  let polling = false
  let emptySince: number | null = null
  // Increasing sequence of confirmed publishes; the highest one is the
  // newest notification on the phone.
  let publishSeq = 0
  // Terminal after stop(): a request tracked by an attention handler that
  // was already in flight when the plugin was disposed must not restart
  // the poll loop.
  let stopped = false

  function pruneExpired(): void {
    const time = now()
    for (let i = pending.length - 1; i >= 0; i--) {
      if (time - pending[i].trackedAt > PENDING_TTL_MS) pending.splice(i, 1)
    }
  }

  function newestPending(): TrackedRequest | null {
    pruneExpired()
    // Untagged typed replies target the most recently PUBLISHED request -
    // publication order, not registration order: concurrent publishes can
    // confirm out of order, and the newest notification on the phone is
    // whichever was published last.
    let best: TrackedRequest | null = null
    for (const entry of pending) {
      if (!entry.published) continue
      if (best == null || entry.publishedSeq > best.publishedSeq) best = entry
    }
    return best
  }

  function removeRequest(request: TrackedRequest): void {
    const index = pending.indexOf(request)
    if (index !== -1) pending.splice(index, 1)
    maybeStop()
  }

  function stopTimer(): void {
    if (timer) {
      clearIntervalFn(timer)
      timer = null
    }
  }

  function maybeStop(): void {
    // Prune on every poll tick as well: an unanswered request must expire
    // on its own, or the poll loop would run forever.
    pruneExpired()
    if (pending.length > 0) {
      emptySince = null
      return
    }
    if (emptySince == null) emptySince = now()
    if (now() - emptySince >= STOP_GRACE_MS) {
      stopTimer()
      since = null
      emptySince = null
    }
  }

  async function confirm(message: string, sessionID?: string): Promise<void> {
    // Never publish after stop(): a poll that was already in flight when
    // the plugin was disposed must not send "no pending request" notes.
    if (stopped) return
    // Request-scoped confirmations carry the session title (like the pushes
    // they answer); notices without a request context keep the generic one.
    const title = (sessionID ? await getSessionTitle(sessionID) : "") || "opencode"
    await ntfy.send({ title, message, tags: ["speech_balloon"] })
  }

  /**
   * Deliver a reply to OpenCode. On failure the request stays pending (so it
   * can be retried), the phone is told, and the error is rethrown for the
   * poll loop's toast.
   */
  async function deliver(
    call: () => Promise<void>,
    request: TrackedRequest,
    failure: string,
  ): Promise<void> {
    try {
      await call()
    } catch (err) {
      await confirm(
        `${failure} (${errorMessage(err)}). The request is still pending; try again or answer in the TUI.`,
        request.sessionID,
      )
      throw err
    }
    removeRequest(request)
  }

  async function dispatch(message: { message?: string }): Promise<void> {
    pruneExpired()
    const text = String(message.message ?? "").trim()
    const match = REPLY_TAG_PATTERN.exec(text)
    let request: TrackedRequest | null
    let body = text
    if (match) {
      // A button tap: route to the request the button was built for, even
      // when newer requests are pending.
      request = pending.findLast((entry) => entry.tag === match[1]) ?? null
      if (!request) {
        await confirm("No pending request matching that button (already answered, or expired).")
        return
      }
      body = match[2].trim()
    } else {
      // A typed reply carries no tag and applies to the newest request.
      request = newestPending()
      if (!request) {
        await confirm("No pending request to answer (already answered, or expired).")
        return
      }
    }

    if (request.kind === "permission") {
      const parsed = parsePermissionReply(body)
      if (!parsed) {
        await confirm('Could not read that reply. Reply "yes", "always", or "no".', request.sessionID)
        return
      }
      await deliver(
        () =>
          reply.permission({
            sessionID: request.sessionID,
            requestID: request.requestID,
            reply: parsed.reply,
            ...(parsed.message ? { message: parsed.message } : {}),
          }),
        request,
        "Could not deliver the answer",
      )
      await confirm(
        parsed.reply === "reject"
          ? `Rejected ${request.permission}.`
          : `Approved ${request.permission} (${parsed.reply}).`,
        request.sessionID,
      )
      return
    }

    const parsed = parseQuestionReply(body, request.questions)
    if (parsed?.reject) {
      await deliver(
        () =>
          reply.rejectQuestion({
            sessionID: request.sessionID,
            formID: request.requestID,
          }),
        request,
        "Could not dismiss the question",
      )
      await confirm("Question dismissed.", request.sessionID)
      return
    }
    if (!parsed?.answers) {
      await confirm(questionHint(request.questions), request.sessionID)
      return
    }
    await deliver(
      () =>
        reply.answerQuestion({
          sessionID: request.sessionID,
          formID: request.requestID,
          answer: answersToForm(parsed.answers as string[][], request.fields),
        }),
      request,
      "Could not deliver the answer",
    )
    await confirm(
      `Answered: ${answerSummary(request.questions, parsed.answers as string[][])}`,
      request.sessionID,
    )
  }

  async function pollOnce(): Promise<void> {
    if (polling) return
    polling = true
    try {
      const result = await ntfy.poll({ since })
      // The poll may have completed after stop() (the plugin was disposed
      // mid-poll): nothing must be dispatched or confirmed anymore.
      if (stopped) return
      if (result.ok) {
        if (result.lastId) since = result.lastId
        for (const message of result.messages) {
          try {
            await dispatch(message)
          } catch (err) {
            onToast(`Notify: reply failed (${errorMessage(err)})`, "error")
          }
        }
      }
      // Expiry and the stop decision run whether or not the poll succeeded:
      // a persistently failing inbox must not keep the loop alive forever.
      maybeStop()
    } finally {
      polling = false
    }
  }

  function startPolling(): void {
    if (timer) return
    timer = setIntervalFn(() => {
      pollOnce().catch(() => {})
    }, POLL_INTERVAL_MS)
    // Never keep the process alive just for the reply poll.
    if (typeof timer.unref === "function") timer.unref()
  }

  return {
    /**
     * Register a request. Callers register BEFORE publishing, passing
     * `{ published: false }`: the push can reach the phone (and be answered
     * by button) before the publish response returns, and the poll cursor
     * starts just before "now" so replies posted in that window are still
     * picked up.
     */
    track(request: BrokerRequest, { published = false }: { published?: boolean } = {}): void {
      if (stopped) return
      if (since == null) since = String(Math.floor(now() / 1000) - 1)
      pending.push({
        kind: request.kind,
        requestID: request.requestID,
        sessionID: request.sessionID,
        permission: request.permission ?? "",
        questions: request.questions,
        fields: request.fields,
        tag: request.tag,
        trackedAt: now(),
        published,
        publishedSeq: published ? ++publishSeq : 0,
      })
      startPolling()
    },
    markPublished(requestID: string): void {
      const entry = pending.find((request) => request.requestID === requestID)
      if (entry && !entry.published) {
        entry.published = true
        entry.publishedSeq = ++publishSeq
      }
    },
    resolve(requestID: string | undefined): void {
      if (requestID === undefined) return
      const index = pending.findIndex((request) => request.requestID === requestID)
      if (index !== -1) pending.splice(index, 1)
      maybeStop()
    },
    clearSession(sessionID: string): void {
      for (let i = pending.length - 1; i >= 0; i--) {
        if (pending[i].sessionID === sessionID) pending.splice(i, 1)
      }
      maybeStop()
    },
    stop(): void {
      stopped = true
      pending.length = 0
      stopTimer()
      since = null
      emptySince = null
    },
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}
