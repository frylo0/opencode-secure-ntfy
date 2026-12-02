// Mapping from V2 OpenCode events onto the domain attention events.
//
// The notification engine never sees transport events: permissions are
// renamed to their V1 vocabulary (action/resources/save) and forms are
// flattened into the question shape the push builders understand.

import type {
  FormFieldShape,
  PermissionRequest,
  Question,
  QuestionRequest,
} from "../../domain/attention.js"

export interface FormOptionLike {
  readonly label: string
  readonly value: string
  readonly description?: string
}

export interface FormFieldLike {
  readonly key: string
  readonly type: string
  readonly title?: string
  readonly description?: string
  readonly custom?: boolean
  readonly options?: readonly FormOptionLike[]
}

export interface FormLike {
  readonly id: string
  readonly sessionID: string
  readonly fields?: readonly FormFieldLike[]
}

export interface PermissionLike {
  readonly id: string
  readonly sessionID: string
  readonly action: string
  readonly resources?: readonly string[]
  readonly save?: readonly string[]
}

/** Map a V2 form into the request shape the formatters and parsers expect. */
export function toQuestionRequest(form: FormLike): QuestionRequest {
  const fields = form.fields ?? []
  const questions: Question[] = fields.map((field) => ({
    // V2's question tool puts the short header in `title` and the actual
    // question in `description`; fall back through both, then the key.
    question: field.description ?? field.title ?? field.key,
    header: field.title ?? field.key,
    options: (field.options ?? []).map((option) => ({
      label: option.label,
      description: option.description ?? "",
    })),
    multiple: field.type === "multiselect",
    custom: field.custom !== false,
  }))
  const shapes: FormFieldShape[] = fields.map((field) => ({
    key: field.key,
    type: field.type,
    options: (field.options ?? []).map((option) => ({
      label: option.label,
      value: option.value,
    })),
  }))
  return {
    sessionID: form.sessionID,
    id: form.id,
    questions,
    fields: shapes,
  }
}

/** Map a V2 permission request onto the V1 names the push builders use. */
export function toPermissionRequest(data: PermissionLike): PermissionRequest {
  return {
    sessionID: data.sessionID,
    id: data.id,
    permission: data.action,
    patterns: data.resources ?? [],
    always: data.save ?? [],
  }
}
