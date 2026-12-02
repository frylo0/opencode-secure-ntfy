// Attention events and their push metadata.
//
// The notification engine works on these domain events, not on transport
// events: the OpenCode adapter maps V2 execution, permission and form events
// onto them once.

export interface LocationLike {
  readonly directory?: string
}

export interface QuestionOption {
  readonly label: string
  readonly description: string
}

export interface Question {
  readonly question: string
  readonly header: string
  readonly options: readonly QuestionOption[]
  readonly multiple: boolean
  readonly custom: boolean
}

/** The raw form shape needed to turn reply-channel answers back into a form. */
export interface FormOptionShape {
  readonly label: string
  readonly value: string
}

export interface FormFieldShape {
  readonly key: string
  readonly type: string
  readonly options: readonly FormOptionShape[]
}

export interface QuestionRequest {
  readonly sessionID: string
  readonly id: string
  readonly questions: readonly Question[]
  readonly fields: readonly FormFieldShape[]
}

export interface PermissionRequest {
  readonly sessionID: string
  readonly id: string
  /** OpenCode calls this the action; the push reads "Permission requested: bash". */
  readonly permission: string
  /** Patterns shown in the push and persisted by "always". */
  readonly patterns: readonly string[]
  readonly always: readonly string[]
}

export type AttentionEvent =
  | { readonly kind: "idle"; readonly sessionID: string; readonly location?: LocationLike }
  | {
      readonly kind: "fail"
      readonly sessionID: string
      readonly location?: LocationLike
      readonly error: string
    }
  | {
      readonly kind: "permission"
      readonly sessionID: string
      readonly location?: LocationLike
      readonly request: PermissionRequest
    }
  | {
      readonly kind: "question"
      readonly sessionID: string
      readonly location?: LocationLike
      readonly request: QuestionRequest
    }

export type AttentionKind = AttentionEvent["kind"]

export interface AttentionMeta {
  readonly priority: string
  readonly tags: readonly string[]
}

export const ATTENTION_META: Readonly<Record<AttentionKind, AttentionMeta>> = {
  permission: { priority: "high", tags: ["warning"] },
  question: { priority: "high", tags: ["question"] },
  idle: { priority: "default", tags: ["white_check_mark"] },
  fail: { priority: "high", tags: ["x"] },
}

/** The event switch (`send.events`) that belongs to a kind. */
export const PUSH_EVENT_KEYS: Readonly<Record<AttentionKind, string>> = {
  idle: "idle",
  fail: "fail",
  permission: "permission",
  question: "question",
}

/** `error.message` of a failed execution, accepting a plain string too. */
export function errorMessage(error: unknown): string {
  if (!error) return ""
  if (typeof error === "string") return error.trim()
  if (typeof error === "object" && "message" in error) {
    return String((error as { message?: unknown }).message ?? "").trim()
  }
  return ""
}
