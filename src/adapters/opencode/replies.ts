// Reply delivery through the V2 OpenCode client.

import type { ReplyPort } from "../../application/ports.js"
import type { TuiContext } from "./context.js"

export function createReplyPort(context: TuiContext): ReplyPort {
  return {
    permission: (input) =>
      context.client.permission.reply({
        sessionID: input.sessionID,
        requestID: input.requestID,
        decision: input.reply,
        ...(input.message ? { message: input.message } : {}),
      }),
    answerQuestion: (input) =>
      context.client.session.form.reply({
        sessionID: input.sessionID,
        formID: input.formID,
        answer: input.answer,
      }),
    rejectQuestion: (input) =>
      context.client.session.form.cancel({
        sessionID: input.sessionID,
        formID: input.formID,
      }),
  }
}
