// Byte-level text limits shared by every push builder.
//
// ntfy counts a message body in bytes, not characters: a char-based cap
// overflows as soon as the text is not ASCII.

/** ntfy's default body limit headroom (4096 minus framing). */
export const DEFAULT_MAX_MESSAGE_BYTES = 3800

// ntfy replaces a blank body with the literal text "triggered" (it treats an
// empty message as a "trigger" notification), so a title-only push would still
// show that phantom description on the phone. A zero-width space is not blank
// as far as ntfy's trimming goes, yet renders as nothing.
export const TITLE_ONLY_BODY = "\u200b"

/** Resolve a configured `maxMessageBytes` value to a positive integer. */
export function normalizeMaxMessageBytes(value: unknown): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_MAX_MESSAGE_BYTES
}

/**
 * Cap a string to `max` UTF-8 bytes, cutting at a word boundary if possible.
 */
export function capBytes(text: unknown, max: number): string {
  const value = String(text ?? "")
  if (Buffer.byteLength(value, "utf8") <= max) return value
  const limit = Math.max(1, max - 3)
  const cut = Buffer.from(value, "utf8")
    .subarray(0, limit)
    .toString("utf8")
    .replace(/\ufffd+$/, "")
  const space = cut.lastIndexOf(" ")
  return `${space > limit * 0.6 ? cut.slice(0, space) : cut}…`
}
