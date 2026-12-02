/** ntfy's default body limit headroom (4096 minus framing). */
export declare const DEFAULT_MAX_MESSAGE_BYTES = 3800;
export declare const TITLE_ONLY_BODY = "\u200B";
/** Resolve a configured `maxMessageBytes` value to a positive integer. */
export declare function normalizeMaxMessageBytes(value: unknown): number;
/**
 * Cap a string to `max` UTF-8 bytes, cutting at a word boundary if possible.
 */
export declare function capBytes(text: unknown, max: number): string;
