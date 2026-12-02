// Notification body builders for the `{full}` texts.

import { capBytes, DEFAULT_MAX_MESSAGE_BYTES } from "./text.js"
import type { PermissionRequest, Question } from "./attention.js"

const AGENT_TEXT_MAX_BYTES = 400

function optionLine(question: Question): string {
  return question.options.map((option, i) => `${i + 1}) ${option.label}`).join("  ")
}

export function questionHint(questions: readonly Question[]): string {
  if (questions.length === 1) {
    const multi = questions[0].multiple ? ' (join multi-select with "+")' : ""
    const custom = questions[0].custom ? ", a label, or your own text" : " or a label"
    return `_Tap the notification to reply by text: a number${custom}${multi}, or "skip" to dismiss._`
  }
  return '_Tap the notification to reply by text: one answer per question, comma-separated (e.g. "1,2"), "+" joins multi-select, empty or "skip" skips a question._'
}

/**
 * Build the markdown push body for a question request (a form or a single
 * question). `maxBytes` caps the body (ntfy counts bytes, not chars); `hint`
 * adds the "how to reply" line only when the push carries reply buttons.
 */
export function formatQuestionMessage(
  questions: readonly Question[],
  agentText: string,
  { maxBytes = DEFAULT_MAX_MESSAGE_BYTES, hint = true }: { maxBytes?: number; hint?: boolean } = {},
): string {
  const lines: string[] = []
  if (agentText) lines.push(capBytes(agentText, AGENT_TEXT_MAX_BYTES), "")
  if (questions.length === 1) {
    lines.push(`**${questions[0].question}**`, optionLine(questions[0]))
  } else {
    questions.forEach((question, i) => {
      const multi = question.multiple ? " *(multi)*" : ""
      lines.push(`**Q${i + 1}: ${question.question}**${multi}`, optionLine(question))
    })
  }
  if (hint) lines.push("", questionHint(questions))
  return capBytes(lines.join("\n"), maxBytes)
}

/** Build the markdown push body for a permission request. */
export function formatPermissionMessage(
  request: PermissionRequest,
  agentText: string,
  { maxBytes = DEFAULT_MAX_MESSAGE_BYTES, hint = true }: { maxBytes?: number; hint?: boolean } = {},
): string {
  const lines: string[] = []
  if (agentText) lines.push(capBytes(agentText, AGENT_TEXT_MAX_BYTES), "")
  const patterns = request.patterns.map((pattern) => `\`${pattern}\``).join(", ")
  lines.push(`**Permission requested: ${request.permission}**`)
  if (patterns) lines.push(patterns)
  if (hint) {
    lines.push(
      "",
      '_Tap the notification to reply by text: "yes" (once), "always", or "no" (optionally "no: reason")._',
    )
  }
  return capBytes(lines.join("\n"), maxBytes)
}

/** Build the push body for a completed task: the agent's last message. */
export function formatIdleMessage(agentText: string, maxBytes = DEFAULT_MAX_MESSAGE_BYTES): string {
  const text = String(agentText ?? "").trim()
  return text ? capBytes(text, maxBytes) : ""
}
