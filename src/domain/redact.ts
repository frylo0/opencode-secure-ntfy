// Redaction rules for push content (`options.ntfy.send.redact`).
//
// Two objects, both "what to match -> what to put instead":
//   - `presets`: named built-in patterns, values are literal replacements;
//   - `patterns`: keys written as JS regex literals (`/source/flags`), values
//     are `String.replace` replacements (so `$1`, `$&` work).
//
// Presets are applied first, then patterns, each object in insertion order.
// Invalid rules warn at startup and are skipped - one bad regex must never
// take the whole push down.

export interface RedactRule {
  readonly pattern: RegExp
  readonly replacement: string
  readonly literal: boolean
}

export interface CompiledRedact {
  readonly rules: RedactRule[]
  readonly warnings: string[]
}

export interface RedactOptions {
  readonly presets?: Readonly<Record<string, string>>
  readonly patterns?: Readonly<Record<string, string>>
}

const PRESETS: Readonly<Record<string, RegExp>> = {
  // API tokens and bearer credentials.
  tokens:
    /(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|tk_[A-Za-z0-9_-]{8,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._~+/=-]+)/g,
  emails: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  urls: /https?:\/\/[^\s<>"'`]+/g,
  // A leading slash not preceded by a word char, ":", "." or another slash,
  // so URL paths and relative paths are left alone.
  "abs-paths": /(?<![\w.:/-])\/(?:[A-Za-z0-9._@+-]+\/)*[A-Za-z0-9._@+-]+/g,
}

const ALLOWED_FLAGS = new Set(["i", "m", "s", "u", "g"])
// Global matching is always on, and sticky matching is meaningless here.
const UNSUPPORTED_FLAGS = new Set(["y"])

/**
 * Split a `/source/flags` key. The closing slash is the last unescaped one, so
 * a regex containing `\/` parses as expected.
 */
export function parsePatternKey(key: string): {
  source?: string
  flags?: string
  error?: string
} {
  const text = String(key)
  if (!text.startsWith("/")) return { error: "must be written as /pattern/flags" }
  let close = -1
  for (let i = text.length - 1; i > 0; i--) {
    if (text[i] !== "/") continue
    let backslashes = 0
    for (let j = i - 1; j >= 0 && text[j] === "\\"; j--) backslashes++
    if (backslashes % 2 === 0) {
      close = i
      break
    }
  }
  if (close <= 0) return { error: "closing / is missing" }
  const source = text.slice(1, close)
  const flags = text.slice(close + 1)
  if (!source) return { error: "empty pattern" }
  for (const flag of flags) {
    if (UNSUPPORTED_FLAGS.has(flag)) return { error: `unsupported flag "${flag}"` }
    if (!ALLOWED_FLAGS.has(flag)) return { error: `unknown flag "${flag}"` }
  }
  return { source, flags }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Compile a `redact` block into an ordered rule list.
 */
export function compileRedact(raw: unknown = {}): CompiledRedact {
  const rules: RedactRule[] = []
  const warnings: string[] = []
  const input = isRecord(raw) ? raw : {}

  const presets = input.presets
  if (isRecord(presets)) {
    for (const [name, replacement] of Object.entries(presets)) {
      const pattern = PRESETS[name]
      if (!pattern) {
        warnings.push(`unknown redact preset "${name}" - skipped`)
        continue
      }
      rules.push({ pattern, replacement: String(replacement), literal: true })
    }
  }

  const patterns = input.patterns
  if (isRecord(patterns)) {
    for (const [key, replacement] of Object.entries(patterns)) {
      const parsed = parsePatternKey(key)
      if (parsed.error) {
        warnings.push(`invalid redact pattern "${key}" (${parsed.error}) - skipped`)
        continue
      }
      const flags = parsed.flags?.includes("g") ? parsed.flags : `${parsed.flags ?? ""}g`
      let pattern: RegExp
      try {
        pattern = new RegExp(parsed.source ?? "", flags)
      } catch (err) {
        warnings.push(`invalid redact pattern "${key}" (${errorMessage(err)}) - skipped`)
        continue
      }
      rules.push({ pattern, replacement: String(replacement), literal: false })
    }
  }

  return { rules, warnings }
}

/** Apply the compiled rules to a string. `$` is never special in presets. */
export function applyRedact(text: unknown, rules: readonly RedactRule[] | undefined): string {
  let out = String(text ?? "")
  if (!rules?.length || !out) return out
  for (const rule of rules) {
    out = rule.literal
      ? out.replace(rule.pattern, () => rule.replacement)
      : out.replace(rule.pattern, rule.replacement)
  }
  return out
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}
