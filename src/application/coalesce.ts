// Coalescer for non-answerable ntfy pushes.
//
// Attention events can fire in bursts (a session cycling busy/idle, several
// sessions finishing together), which would spam the phone with repeated or
// near-identical notifications. Pushes routed through the coalescer are
// instead collapsed and stacked:
//
//   - a push identical (title + message) to one sent recently is dropped
//   - pushes arriving within the batch window are stacked into a single
//     notification, their messages joined with a separator; each message
//     gets an equal share of the byte budget so one long message cannot
//     push the others out, and the total is capped to the configured limit
//
// Answerable pushes (questions and permissions) bypass the coalescer
// entirely: they need their own notification with buttons, and the reply
// channel tracks their ids.

import type { LocationLike } from "../domain/attention.js"
import { capBytes } from "../domain/text.js"
import type { NtfySendResult } from "./ports.js"

const BATCH_MS = 5000
const DEDUPE_MS = 60_000
const SEPARATOR = "\n\n---\n\n"
const SEPARATOR_BYTES = Buffer.byteLength(SEPARATOR, "utf8")

export interface LateTitle {
  readonly sessionID: string
  readonly location?: LocationLike
}

export interface PushItem {
  readonly title?: string
  readonly message?: string
  readonly priority?: string | number
  readonly tags?: readonly string[]
  readonly markdown?: boolean
  /** A provisional title that must be re-resolved before publishing. */
  readonly lateTitle?: LateTitle
}

export interface CoalescedPush {
  readonly title?: string
  readonly message?: string
  readonly priority?: string | number
  readonly tags?: readonly string[]
  readonly markdown?: boolean
  readonly lateTitle?: LateTitle
}

export interface PushCoalescer {
  push(item: PushItem): void
  flush(): Promise<void>
  stop(): void
}

// Ranks mirror ntfy's numeric priorities (1-5), so names and numbers can be
// compared directly.
const PRIORITY_RANK: Readonly<Record<string, number>> = {
  min: 1,
  low: 2,
  default: 3,
  high: 4,
  urgent: 5,
  max: 5,
}

function priorityRank(priority: string | number | undefined): number {
  if (typeof priority === "number" && Number.isFinite(priority)) {
    return Math.min(5, Math.max(1, Math.round(priority)))
  }
  return PRIORITY_RANK[String(priority)] ?? PRIORITY_RANK.default
}

function keyOf(item: PushItem): string {
  // A provisional title (the session's own title was still being generated)
  // must not collapse pushes from different sessions that share the fallback.
  const scope = item.lateTitle?.sessionID ?? ""
  return `${scope}\u0000${item.title ?? ""}\u0000${item.message ?? ""}`
}

export interface CoalescerOptions {
  readonly send: (item: CoalescedPush) => Promise<NtfySendResult>
  readonly onSent?: (result: NtfySendResult) => void
  readonly batchMs?: number
  readonly dedupeMs?: number
  readonly maxBytes?: number
  readonly now?: () => number
  readonly setTimeoutFn?: typeof setTimeout
  readonly clearTimeoutFn?: typeof clearTimeout
}

export function createPushCoalescer({
  send,
  onSent = () => {},
  batchMs = BATCH_MS,
  dedupeMs = DEDUPE_MS,
  maxBytes = 3800,
  now = Date.now,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
}: CoalescerOptions): PushCoalescer {
  const queued: PushItem[] = []
  const sent: Array<{ key: string; at: number }> = []
  let timer: ReturnType<typeof setTimeout> | null = null
  let flushing = false

  function pruneRecent(): void {
    const time = now()
    for (let i = sent.length - 1; i >= 0; i--) {
      if (time - sent[i].at > dedupeMs) sent.splice(i, 1)
    }
  }

  function schedule(): void {
    if (timer) return
    timer = setTimeoutFn(() => {
      timer = null
      void flush()
    }, batchMs)
    if (typeof timer.unref === "function") timer.unref()
  }

  async function flush(): Promise<void> {
    if (flushing || queued.length === 0) return
    flushing = true
    const items = queued.splice(0)
    try {
      const last = items.at(-1) as PushItem
      const messages = [...new Set(items.map((item) => item.message ?? ""))]
      // Split the byte budget evenly across the stacked messages (minus the
      // separators), then guard the total. Without this, one long message
      // would consume the whole cap and the rest would vanish entirely.
      const share = Math.max(
        1,
        Math.floor((maxBytes - (messages.length - 1) * SEPARATOR_BYTES) / messages.length),
      )
      const message = capBytes(
        messages.map((entry) => capBytes(entry, share)).join(SEPARATOR),
        maxBytes,
      )
      // The stacked notification carries the highest priority among the
      // queued items; a configured low or numeric priority survives instead
      // of being promoted to the default.
      const priority = items.reduce<string | number | undefined>(
        (best, item) =>
          priorityRank(item.priority) > priorityRank(best) ? item.priority : best,
        items[0].priority,
      )
      const result = await send({
        title: last.title,
        message,
        priority,
        tags: last.tags,
        markdown: items.some((item) => item.markdown),
        // The stacked notification carries the last item's title, so its
        // provisional-title marker travels with it.
        ...(last.lateTitle ? { lateTitle: last.lateTitle } : {}),
      })
      // Only remember successful sends: a failed one should be retried on
      // the next attention event rather than suppressed.
      if (result.ok) {
        const time = now()
        for (const item of items) sent.push({ key: keyOf(item), at: time })
        pruneRecent()
      }
      onSent(result)
    } finally {
      flushing = false
    }
  }

  return {
    /**
     * Queue a push. An identical push sent or queued recently is collapsed
     * (dropped) instead of queued again.
     */
    push(item: PushItem): void {
      pruneRecent()
      const key = keyOf(item)
      if (sent.some((entry) => entry.key === key)) return
      if (queued.some((entry) => keyOf(entry) === key)) return
      queued.push(item)
      if (batchMs <= 0) void flush()
      else schedule()
    },
    /** Send everything queued now (also used when batchMs is 0). */
    flush,
    /** Drop queued pushes and cancel the pending flush. */
    stop(): void {
      if (timer) {
        clearTimeoutFn(timer)
        timer = null
      }
      queued.length = 0
    },
  }
}
