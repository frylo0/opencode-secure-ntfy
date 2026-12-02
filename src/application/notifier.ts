// The notification engine.
//
// On attention events (a task finishing or failing, permission asked,
// question asked), the engine sends an ntfy push when the event/project
// filters allow it. Local signals - terminal title/blink, sound and desktop
// notifications - are handled by OpenCode itself; this engine only sends
// pushes.
//
// With the V2 shared server every TUI instance receives every event, so
// exactly one instance signals each session. The composition root supplies
// `ownsSession` from the cross-instance ownership registry.

import { randomUUID } from "node:crypto"
import {
  ATTENTION_META,
  errorMessage,
  type AttentionEvent,
  type LocationLike,
} from "../domain/attention.js"
import {
  formatIdleMessage,
  formatPermissionMessage,
  formatQuestionMessage,
} from "../domain/messages.js"
import {
  FULL_TEXT,
  TITLE_FALLBACK,
  allowProject,
  resolveNotificationTitle,
  resolveText,
  titleUsesSession,
  type NtfyOptions,
} from "../domain/options.js"
import { applyRedact } from "../domain/redact.js"
import {
  permissionActions,
  questionActions,
  type NotificationAction,
} from "../domain/replies.js"
import { capBytes } from "../domain/text.js"
import {
  createPushCoalescer,
  type CoalescedPush,
  type CoalescerOptions,
  type PushCoalescer,
} from "./coalesce.js"
import { createReplyBroker, type BrokerRequest, type ReplyBroker } from "./reply-broker.js"
import type {
  NtfyPort,
  NtfySendResult,
  ReplyPort,
  SessionPort,
  ToastPort,
} from "./ports.js"

const DEBOUNCE_MS = 2000
// Permission prompts and questions answered within this window never signal.
// Auto-accept (`--auto`) replies from the TUI client, so the server still
// emits every request and its reply, milliseconds apart.
const REQUEST_GRACE_MS = 1500
// OpenCode generates a new session's title asynchronously, so the first
// attention event of a fresh session can be assembled before the title exists.
// Pushes wait in the coalescer for a few seconds anyway; a title that is still
// missing when one is about to be published is re-resolved, bounded by this
// deadline.
const TITLE_RETRY_MS = 4000
const TITLE_RETRY_POLL_MS = 200

interface ResolvedSessionInfo {
  readonly title: string
  readonly directory: string
}

interface PendingRequest {
  readonly timer: ReturnType<typeof setTimeout>
  readonly sessionID: string
}

export interface NotifierDeps {
  readonly options: NtfyOptions
  readonly ntfy: NtfyPort
  readonly sessions: SessionPort
  readonly reply?: ReplyPort
  readonly toast: ToastPort
  /** False when another TUI instance owns the session; undefined when unknown. */
  readonly ownsSession?: (sessionID: string) => boolean | undefined
  readonly createCoalescer?: (options: CoalescerOptions) => PushCoalescer
  readonly generateReplyTag?: () => string
  /** How long a permission prompt or question waits for an answer. 0 signals immediately. */
  readonly requestGraceMs?: number
  readonly debounceMs?: number
  readonly now?: () => number
  readonly setTimeoutFn?: typeof setTimeout
  readonly clearTimeoutFn?: typeof clearTimeout
  readonly setIntervalFn?: typeof setInterval
  readonly clearIntervalFn?: typeof clearInterval
  readonly wait?: (milliseconds: number) => Promise<void>
}

export interface Notifier {
  /** False when ntfy is not configured or unavailable: every method is a no-op. */
  readonly active: boolean
  attention(event: AttentionEvent): Promise<void>
  busy(sessionID: string): void
  settle(requestID: string | undefined): void
  dispose(): void
}

export function createNotifier(deps: NotifierDeps): Notifier {
  const { options, ntfy, sessions, reply, toast } = deps
  const sendConfig = options.send
  const rules = sendConfig.redact.rules
  const now = deps.now ?? Date.now
  const setTimeoutFn = deps.setTimeoutFn ?? setTimeout
  const clearTimeoutFn = deps.clearTimeoutFn ?? clearTimeout
  const wait =
    deps.wait ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => {
        setTimeoutFn(resolve, milliseconds)
      }))
  const requestGraceMs = deps.requestGraceMs ?? REQUEST_GRACE_MS
  const debounceMs = deps.debounceMs ?? DEBOUNCE_MS
  const generateReplyTag =
    deps.generateReplyTag ?? (() => randomUUID().replace(/-/g, "").slice(0, 6))
  const maxBytes = options.maxMessageBytes

  // Startup warnings - never throw, just inform the user what is disabled.
  for (const warning of options.warnings) toast(`Notify: ${warning}`, "warning")
  if (ntfy.configured && !ntfy.available) {
    toast(`Notify: ntfy push disabled (${ntfy.reason})`, "warning")
  }

  if (!ntfy.available) {
    return {
      active: false,
      async attention() {},
      busy() {},
      settle() {},
      dispose() {},
    }
  }

  // Resolve the session's title/directory for a push or a reply-channel
  // confirmation. An unknown session contributes nothing, so `{project}`
  // and the project filters fall back instead of trusting a stale location.
  async function sessionInfoFor(
    sessionID: string,
    location: LocationLike | undefined,
  ): Promise<ResolvedSessionInfo> {
    try {
      const info = await sessions.info(sessionID)
      return {
        title: info.title || "",
        directory: info.directory || (info.found ? location?.directory : "") || "",
      }
    } catch {
      return { title: "", directory: "" }
    }
  }

  function titleFrom(sessionInfo: ResolvedSessionInfo): string {
    return resolveNotificationTitle(sendConfig.title, {
      sessionTitle: sessionInfo.title || "",
      directory: sessionInfo.directory || "",
    })
  }

  // The configured title (`{session}`, `{project}`, a literal or false),
  // shared by pushes and reply-channel confirmations.
  async function pushTitle(sessionID: string, location?: LocationLike): Promise<string> {
    return titleFrom(await sessionInfoFor(sessionID, location))
  }

  // Re-resolve a session-derived title just before publishing. A brand-new
  // session's title is generated asynchronously, so the push may have been
  // assembled while it was still empty and would otherwise fall back to
  // "opencode". Waiting is bounded: if the title never lands (closed or
  // unknown session), the already-built title stays.
  async function settledTitle(sessionID: string, location: LocationLike | undefined): Promise<string> {
    const deadline = now() + TITLE_RETRY_MS
    for (;;) {
      const info = await sessionInfoFor(sessionID, location)
      if (info.title) return applyRedact(titleFrom(info), rules)
      if (now() >= deadline) return ""
      await wait(TITLE_RETRY_POLL_MS)
    }
  }

  // Reply channel: questions and permission prompts pushed to ntfy carry
  // their content and can be answered from the phone via the per-instance
  // reply topic. Anyone who can publish to the topic can answer, so it can be
  // disabled with `send.questionBtns` / `send.permissionBtns`.
  const repliesEnabled = sendConfig.btns.question || sendConfig.btns.permission
  let broker: ReplyBroker | null = null
  if (repliesEnabled && reply) {
    broker = createReplyBroker({
      ntfy,
      reply,
      // Confirmation pushes carry the same title as the pushes they answer.
      getSessionTitle: (sessionID) => pushTitle(sessionID),
      onToast: toast,
      ...(deps.now ? { now: deps.now } : {}),
      ...(deps.setIntervalFn ? { setIntervalFn: deps.setIntervalFn } : {}),
      ...(deps.clearIntervalFn ? { clearIntervalFn: deps.clearIntervalFn } : {}),
    })
  }

  // Non-answerable pushes go through a coalescer: identical consecutive
  // pushes collapse and bursts stack into one notification, capped to the
  // configured byte limit.
  const pushes = (deps.createCoalescer ?? createPushCoalescer)({
    send: async (item: CoalescedPush): Promise<NtfySendResult> => {
      // `lateTitle` marks a push whose title was still being generated when
      // it was queued; by publish time (the coalescer batches for seconds)
      // the session title usually exists.
      let push = item
      if (item.lateTitle) {
        const title = await settledTitle(item.lateTitle.sessionID, item.lateTitle.location)
        if (title) push = { ...item, title }
      }
      return ntfy.send(push)
    },
    maxBytes,
    onSent: (result) => {
      if (!result.ok && !result.skipped) {
        toast(`Notify: ntfy push failed (${result.error})`, "error")
      }
    },
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.setTimeoutFn ? { setTimeoutFn: deps.setTimeoutFn } : {}),
    ...(deps.clearTimeoutFn ? { clearTimeoutFn: deps.clearTimeoutFn } : {}),
  })

  let lastNotifyTime = 0
  // Bumped per session whenever it goes busy. Attention handling captures
  // the epoch of its own session and aborts if that session went busy
  // again while awaiting slow work, so it never re-signals a session the
  // user has already returned to - but an unrelated session going busy must
  // not cancel another session's notification.
  const busyEpochs = new Map<string, number>()
  const busySessions = new Set<string>()
  // Requests still inside their grace window.
  const pendingRequests = new Map<string, PendingRequest>()
  let disposed = false

  function epochOf(sessionID: string): number {
    return busyEpochs.get(sessionID) ?? 0
  }

  function cancelPendingRequest(requestID: string | undefined): void {
    if (requestID === undefined) return
    const pending = pendingRequests.get(requestID)
    if (!pending) return
    clearTimeoutFn(pending.timer)
    pendingRequests.delete(requestID)
  }

  // An execution that ended no longer waits on any of its requests.
  function cancelPendingRequests(sessionID: string): void {
    for (const [requestID, pending] of pendingRequests) {
      if (pending.sessionID === sessionID) cancelPendingRequest(requestID)
    }
  }

  async function sendNtfyNotification(
    event: AttentionEvent,
    stale: () => boolean,
    sessionInfo: ResolvedSessionInfo,
  ): Promise<{ requestID: string } | null> {
    const sessionID = event.sessionID
    const meta = ATTENTION_META[event.kind]
    const texts = sendConfig.texts
    const btns = sendConfig.btns
    let title = titleFrom(sessionInfo)
    // A session-derived title may still be generating. Retry only when the
    // result is the placeholder fallback: with `{project}` the directory
    // basename is already final and needs no wait.
    const lateTitle =
      titleUsesSession(sendConfig.title) && !sessionInfo.title && title === TITLE_FALLBACK
        ? { sessionID, location: event.location }
        : null

    // A request is answerable (buttons + click + polling) only when its
    // button switch is on; otherwise it is a plain informational push that
    // can only be answered in the TUI.
    const answerable =
      broker !== null &&
      ((event.kind === "permission" && btns.permission) ||
        (event.kind === "question" && btns.question))
    // Buttons post "<tag> <reply>" so a tap is routed back to this exact
    // request, not to whichever request happens to be newest.
    const replyTag = answerable ? generateReplyTag() : null

    // The agent's last message is context for `{full}` bodies; skip the
    // lookup when the configured text does not include it.
    const needsAgentText =
      (event.kind === "permission" && texts.permission === FULL_TEXT) ||
      (event.kind === "question" && texts.question === FULL_TEXT) ||
      (event.kind === "idle" && texts.idle === FULL_TEXT)
    const agentText = needsAgentText ? (await sessions.lastAgentText(sessionID)) || "" : ""

    // Build the event's own content first, then let the configured text
    // replace it with a literal or drop it (`false`).
    let full: string
    let spec = texts.fail
    let actions: NotificationAction[] | null = null
    if (event.kind === "permission") {
      spec = texts.permission
      full = formatPermissionMessage(event.request, agentText, {
        maxBytes,
        hint: btns.permission,
      })
      if (answerable) actions = permissionActionsFor(event.request, replyTag)
    } else if (event.kind === "question") {
      spec = texts.question
      full = formatQuestionMessage(event.request.questions, agentText, {
        maxBytes,
        hint: btns.question,
      })
      if (answerable) actions = questionActionsFor(event.request.questions, replyTag)
    } else if (event.kind === "idle") {
      spec = texts.idle
      full = formatIdleMessage(agentText, maxBytes)
    } else {
      const message = errorMessage(event.error)
      full = message ? `Session failed: ${message}` : "Session failed"
    }

    let message = resolveText(spec, full)
    const markdown = spec === FULL_TEXT && message !== ""

    // Redact before capping: the byte limit applies to what is published.
    title = applyRedact(title, rules)
    message = applyRedact(message, rules)
    if (actions) {
      actions = actions.map((action) => ({
        ...action,
        label: applyRedact(action.label, rules),
      }))
    }
    message = capBytes(message, maxBytes)

    // Nothing to say (both header and body empty): no push at all.
    if (!title && !message) return null

    const priority = options.priority || meta.priority

    // The lookups above (tab name, title, agent text) can be slow; pushes may
    // have been turned off, the session gone busy again, or the plugin
    // disposed while they ran. Revalidate before anything is enqueued or
    // published.
    if (stale()) return null

    if (!answerable) {
      // Through the coalescer: identical consecutive pushes collapse, and
      // bursts stack into one capped notification.
      pushes.push({
        title,
        message,
        priority,
        tags: meta.tags,
        markdown,
        ...(lateTitle ? { lateTitle } : {}),
      })
      return null
    }

    const answerableEvent =
      event.kind === "permission" || event.kind === "question" ? event : null
    if (!answerableEvent || !broker || !replyTag) return null

    // Register the request before publishing: the push can reach the phone
    // (and be answered by button) before the publish response returns.
    const request: BrokerRequest = {
      kind: answerableEvent.kind === "permission" ? "permission" : "question",
      requestID: answerableEvent.request.id,
      sessionID,
      permission:
        answerableEvent.kind === "permission" ? answerableEvent.request.permission : undefined,
      questions: answerableEvent.kind === "question" ? answerableEvent.request.questions : [],
      fields: answerableEvent.kind === "question" ? answerableEvent.request.fields : [],
      tag: replyTag,
    }
    broker.track(request, { published: false })

    const result = await ntfy.send({
      title,
      message,
      priority,
      tags: meta.tags,
      markdown,
      ...(actions ? { actions } : {}),
      // Tapping the push opens the reply topic's web view so it can also be
      // answered by text (the mobile apps cannot publish on their own).
      ...(options.click && ntfy.replyUrl ? { click: ntfy.replyUrl } : {}),
    })
    if (!result.ok && !result.skipped) {
      broker.resolve(request.requestID)
      toast(`Notify: ntfy push failed (${result.error})`, "error")
      return null
    }
    broker.markPublished(request.requestID)
    return { requestID: request.requestID }
  }

  async function handleAttention(event: AttentionEvent): Promise<void> {
    const sessionID = event.sessionID
    if (event.kind === "fail") {
      // A failed execution ends the busy cycle like a completion does: bump
      // the epoch so any in-flight attention work for this session is
      // dropped, then clear the busy marker.
      busyEpochs.set(sessionID, epochOf(sessionID) + 1)
      busySessions.delete(sessionID)
    }
    const epoch = epochOf(sessionID)
    if (event.kind === "idle") {
      if (!busySessions.has(sessionID)) return
      busySessions.delete(sessionID)
      if (sessions.isSubagent(sessionID)) return
      // With background subagents, a direct child finishing re-wakes this
      // session, so its turn is not over yet: signalling now would fire
      // again when the session finally completes.
      if (sessions.hasRunningChild(sessionID)) return
    }

    const time = now()
    if (time - lastNotifyTime < debounceMs) return
    lastNotifyTime = time

    // `send.events` and `send.projects` gate the push.
    const eventsAllowed = sendConfig.events[event.kind] === true
    const sessionInfo = eventsAllowed ? await sessionInfoFor(sessionID, event.location) : null
    const pushAllowed =
      eventsAllowed && allowProject(sendConfig.projects, sessionInfo?.directory)

    // The probes above awaited subprocesses; if this session went busy again
    // in the meantime (or the plugin was disposed) this event is stale.
    if (disposed || epoch !== epochOf(sessionID)) return
    if (!pushAllowed || !sessionInfo) return

    const pushed = await sendNtfyNotification(
      event,
      () => disposed || epoch !== epochOf(sessionID) || !pushAllowed,
      sessionInfo,
    )
    // The user may have answered (or the plugin was disposed) while the push
    // was in flight: untrack a request whose session was settled meanwhile.
    if (pushed && (disposed || epoch !== epochOf(sessionID))) {
      broker?.resolve(pushed.requestID)
    }
  }

  async function signal(event: AttentionEvent): Promise<void> {
    // Another instance's attention is that instance's job.
    if (deps.ownsSession?.(event.sessionID) === false) return
    try {
      await handleAttention(event)
    } catch (err) {
      toast(`Notify error: ${errorMessage(err)}`, "error")
    }
  }

  return {
    active: true,
    async attention(event: AttentionEvent): Promise<void> {
      const requestID =
        event.kind === "permission" || event.kind === "question"
          ? event.request.id
          : undefined
      if (requestID === undefined) {
        cancelPendingRequests(event.sessionID)
        await signal(event)
        return
      }
      if (requestGraceMs <= 0) {
        await signal(event)
        return
      }
      // Wait for a quick answer (auto-accept, another client) before
      // signalling; the reply cancels the pending signal.
      cancelPendingRequest(requestID)
      const timer = setTimeoutFn(() => {
        pendingRequests.delete(requestID)
        if (!disposed) void signal(event)
      }, requestGraceMs)
      if (typeof timer.unref === "function") timer.unref()
      pendingRequests.set(requestID, { timer, sessionID: event.sessionID })
    },
    busy(sessionID: string): void {
      // A subagent going busy must not settle the parent's pending requests,
      // and it never signals on completion either.
      if (sessions.isSubagent(sessionID)) return
      // Bookkeeping runs for every session: ownership is decided when the
      // session needs attention, by which time every instance has published
      // its route.
      busyEpochs.set(sessionID, epochOf(sessionID) + 1)
      busySessions.add(sessionID)
      broker?.clearSession(sessionID)
    },
    settle(requestID: string | undefined): void {
      cancelPendingRequest(requestID)
      broker?.resolve(requestID)
    },
    dispose(): void {
      disposed = true
      for (const { timer } of pendingRequests.values()) clearTimeoutFn(timer)
      pendingRequests.clear()
      pushes.stop()
      broker?.stop()
    },
  }
}

// Kept as small wrappers so the reply builder types stay domain-level.
function permissionActionsFor(
  request: Extract<AttentionEvent, { kind: "permission" }>["request"],
  tag: string | null,
): NotificationAction[] | null {
  return tag ? permissionActions(request, tag) : null
}

function questionActionsFor(
  questions: Extract<AttentionEvent, { kind: "question" }>["request"]["questions"],
  tag: string | null,
): NotificationAction[] | null {
  return tag ? questionActions(questions, tag) : null
}
