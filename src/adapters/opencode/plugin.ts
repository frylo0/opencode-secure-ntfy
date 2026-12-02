// The TUI plugin composition root.
//
// Wires the notification engine to the V2 TUI context: options, the ntfy
// transport, the session store, reply delivery and cross-instance ownership.
// V2 events are mapped onto domain attention events here.

import { randomUUID } from "node:crypto"
import { Plugin } from "@opencode/plugin/tui"
import { createNotifier } from "../../application/notifier.js"
import { errorMessage, type AttentionEvent } from "../../domain/attention.js"
import type { ToastPort } from "../../application/ports.js"
import { resolveNtfyOptions } from "../infrastructure/config.js"
import { createNtfy } from "../infrastructure/ntfy.js"
import { toPermissionRequest, toQuestionRequest } from "./events.js"
import { createInstanceOwnership } from "./ownership.js"
import { createReplyPort } from "./replies.js"
import { createSessionPort } from "./session.js"

function randomSuffix(length: number): string {
  return randomUUID().replace(/-/g, "").slice(0, length)
}

export default Plugin.define({
  id: "opencode-secure-ntfy",
  async setup(context) {
    const toast: ToastPort = (message, variant = "info") =>
      context.ui.toast.show({ message, variant, duration: 4000 })

    // The raw `options.ntfy` block is resolved once: inline/file/env secrets
    // and the `send` sub-block (texts, buttons, title, events, redact,
    // projects). Warnings are non-fatal; a resolution error disables ntfy
    // with a startup toast.
    const options = resolveNtfyOptions(context.options?.ntfy)

    // Replies are routed to a per-instance reply topic (base topic + random
    // suffix): every opencode process gets its own inbox, so multiple
    // instances sharing the base topic never consume each other's pushes or
    // answers. Only the base topic needs to be subscribed to.
    const replyTopic = options.topic ? `${options.topic}-${randomSuffix(8)}` : undefined

    const ntfy = await createNtfy({ config: options, replyTopic })
    const sessions = createSessionPort(context)
    const ownership = createInstanceOwnership(context)

    const notifier = createNotifier({
      options,
      ntfy,
      sessions,
      reply: createReplyPort(context),
      toast,
      // With the shared server every instance receives every event; the
      // registry decides which one signals (see application/ownership.ts).
      ownsSession: (sessionID) => ownership?.owns(sessionID),
    })

    if (!notifier.active) {
      return () => {
        void ownership?.dispose()
      }
    }

    const unsubscribers: Array<() => void> = []

    // `session.execution.started` is the live V2 busy signal; the legacy
    // `session.status` busy event is kept as a secondary source.
    unsubscribers.push(
      context.data.on("session.execution.started", (event) =>
        notifier.busy(event.data.sessionID),
      ),
      context.data.on("session.status", (event) => {
        if (event.data.status.type === "busy") notifier.busy(event.data.sessionID)
      }),
      context.data.on("permission.replied", (event) => notifier.settle(event.data.requestID)),
      context.data.on("form.replied", (event) => notifier.settle(event.data.id)),
      context.data.on("form.cancelled", (event) => notifier.settle(event.data.id)),
    )

    const attention = (event: AttentionEvent): void => {
      void notifier.attention(event)
    }

    // V2 execution events carry the completion and failure signals. The
    // legacy `session.idle` is deprecated and has no producer, so relying on
    // it would silently drop every finished task.
    unsubscribers.push(
      context.data.on("session.execution.succeeded", (event) =>
        attention({ kind: "idle", sessionID: event.data.sessionID, location: event.location }),
      ),
      context.data.on("session.execution.interrupted", (event) =>
        attention({ kind: "idle", sessionID: event.data.sessionID, location: event.location }),
      ),
      context.data.on("session.execution.failed", (event) =>
        attention({
          kind: "fail",
          sessionID: event.data.sessionID,
          location: event.location,
          error: errorMessage(event.data.error),
        }),
      ),
      context.data.on("permission.asked", (event) =>
        attention({
          kind: "permission",
          sessionID: event.data.sessionID,
          location: event.location,
          request: toPermissionRequest(event.data),
        }),
      ),
      context.data.on("form.created", (event) =>
        attention({
          kind: "question",
          sessionID: event.data.form.sessionID,
          location: event.location,
          request: toQuestionRequest(event.data.form),
        }),
      ),
    )

    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe()
      notifier.dispose()
      void ownership?.dispose()
    }
  },
})
