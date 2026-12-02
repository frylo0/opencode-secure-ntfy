// Reply parsing and notification action buttons.
//
// The reply channel accepts short text messages from the phone and turns them
// into permission decisions or question answers. Parsing is strict: an
// unparseable reply gets a hint instead of a guess.

import type { FormFieldShape, PermissionRequest, Question } from "./attention.js"

// A button body is "<tag> <reply>", the tag being six hex chars.
export const REPLY_TAG_PATTERN = /^([0-9a-f]{6})\s+(\S[\s\S]*)$/

export interface ParsedPermissionReply {
  reply: "once" | "always" | "reject"
  message?: string
}

export interface ParsedQuestionReply {
  reject?: boolean
  answers?: string[][]
}

/** Parse a permission reply: "yes"/"always"/"no" (case-insensitive). */
export function parsePermissionReply(text: string | undefined): ParsedPermissionReply | null {
  const trimmed = String(text ?? "").trim()
  const [head, ...rest] = trimmed.split(/\s*[:\s]\s*/)
  const word = head.toLowerCase()
  const feedback = rest.join(" ").trim()
  if (word === "no" || word === "n" || word === "reject" || word === "deny") {
    return feedback ? { reply: "reject", message: feedback } : { reply: "reject" }
  }
  if (word === "always" || word === "a" || word === "forever") return { reply: "always" }
  if (word === "yes" || word === "y" || word === "once" || word === "ok" || word === "allow") {
    return { reply: "once" }
  }
  return null
}

function parseSelection(token: string, question: Question): string | null {
  const options = question.options
  const index = Number(token)
  if (Number.isInteger(index) && index >= 1 && index <= options.length) {
    return options[index - 1].label
  }
  const label = options.find((option) => option.label.toLowerCase() === token.toLowerCase())?.label
  return label ?? null
}

function parsePart(part: string, question: Question): string[] | null {
  if (part === "") return []
  const tokens = part.split("+").map((token) => token.trim())
  const labels = tokens.map((token) => parseSelection(token, question))
  if (labels.some((label) => label === null)) return null
  if (labels.length > 1 && !question.multiple) return null
  return labels as string[]
}

/**
 * Parse a question reply against the request's questions (a request can hold
 * several questions - a form - and must be answered in one go).
 *
 * Accepted shapes:
 *   - "skip" / "reject" / "cancel" to dismiss the request
 *   - single question: option number ("2"), option label, several numbers
 *     joined with "+" when multi-select ("1+3"), or free text when the
 *     question allows custom answers
 *   - multiple questions: one answer per question, comma-separated in order
 *     ("1,2" or "1+3,skip"); an empty part leaves that question unanswered
 */
export function parseQuestionReply(
  text: string | undefined,
  questions: readonly Question[],
): ParsedQuestionReply | null {
  const trimmed = String(text ?? "").trim()
  if (/^(skip|reject|cancel|dismiss)$/i.test(trimmed)) return { reject: true }
  if (questions.length === 1) {
    const part = parsePart(trimmed, questions[0])
    if (part) return { answers: [part] }
    if (questions[0].custom) {
      // A "+"-joined list of valid options on a single-select question looks
      // like an attempted multi-select: treat it as invalid rather than as a
      // literal custom answer.
      const tokens = trimmed.split("+").map((token) => token.trim())
      const looksLikeMulti =
        tokens.length > 1 && tokens.every((token) => parseSelection(token, questions[0]) !== null)
      if (!looksLikeMulti) return { answers: [[trimmed]] }
    }
    return null
  }
  const parts = trimmed.split(",").map((part) => part.trim())
  if (parts.length !== questions.length) return null
  const answers = parts.map((part, i) => {
    if (/^(skip|)$/i.test(part)) return []
    return parsePart(part, questions[i])
  })
  if (answers.some((answer) => answer === null)) return null
  return { answers: answers as string[][] }
}

const ACTION_LABEL_MAX_CHARS = 24

function actionLabel(text: string): string {
  const value = String(text ?? "").trim()
  if (value.length <= ACTION_LABEL_MAX_CHARS) return value
  return `${value.slice(0, ACTION_LABEL_MAX_CHARS)}...`
}

export interface NotificationAction {
  readonly label: string
  readonly body: string
}

/**
 * Notification action buttons for a permission request: tapping one POSTs
 * "tag reply" to the topic, so the answer is routed back to this exact
 * request. "Always" is only offered when the request lists patterns to
 * persist.
 */
export function permissionActions(
  request: PermissionRequest,
  tag: string,
): NotificationAction[] {
  const actions: NotificationAction[] = [{ label: "Approve once", body: `${tag} yes` }]
  if (request.always.length > 0) actions.push({ label: "Always", body: `${tag} always` })
  actions.push({ label: "Reject", body: `${tag} no` })
  return actions
}

/**
 * Notification action buttons for a question: one button per option, posting
 * "tag number". Only single questions get buttons (forms and multi-select need
 * a typed reply), and ntfy allows at most three buttons.
 */
export function questionActions(
  questions: readonly Question[],
  tag: string,
): NotificationAction[] {
  if (questions.length !== 1) return []
  const question = questions[0]
  if (question.multiple) return []
  return question.options
    .slice(0, 3)
    .map((option, i) => ({ label: actionLabel(option.label), body: `${tag} ${i + 1}` }))
}

/**
 * Turn the reply channel's per-question answer arrays into the keyed answer
 * object a V2 form expects, using the field order from the original form.
 */
export function answersToForm(
  answers: readonly (readonly string[])[],
  fields: readonly FormFieldShape[],
): Record<string, string | number | boolean | string[]> {
  const result: Record<string, string | number | boolean | string[]> = {}
  answers.forEach((answer, index) => {
    const field = fields[index]
    if (!field || answer == null) return
    if (field.type === "multiselect") {
      result[field.key] = answer.map((label) => {
        const option = field.options.find(
          (item) => item.label === label || item.value === label,
        )
        return option ? option.value : label
      })
      return
    }
    if (field.type === "boolean") {
      result[field.key] = /^(yes|true|1)$/i.test(answer[0] ?? "")
      return
    }
    if (field.type === "number" || field.type === "integer") {
      const value = Number(answer[0])
      result[field.key] = Number.isNaN(value) ? answer[0] : value
      return
    }
    // The reply channel sends option labels; a single-select string field
    // needs the option's value when label and value differ.
    if (field.options.length > 0) {
      const option = field.options.find(
        (item) => item.label === answer[0] || item.value === answer[0],
      )
      result[field.key] = option ? option.value : answer[0]
      return
    }
    result[field.key] = answer[0]
  })
  return result
}
