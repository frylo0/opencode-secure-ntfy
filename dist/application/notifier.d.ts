import { type AttentionEvent } from "../domain/attention.js";
import { type NtfyOptions } from "../domain/options.js";
import { type CoalescerOptions, type PushCoalescer } from "./coalesce.js";
import type { NtfyPort, ReplyPort, SessionPort, ToastPort } from "./ports.js";
export interface NotifierDeps {
    readonly options: NtfyOptions;
    readonly ntfy: NtfyPort;
    readonly sessions: SessionPort;
    readonly reply?: ReplyPort;
    readonly toast: ToastPort;
    /** False when another TUI instance owns the session; undefined when unknown. */
    readonly ownsSession?: (sessionID: string) => boolean | undefined;
    readonly createCoalescer?: (options: CoalescerOptions) => PushCoalescer;
    readonly generateReplyTag?: () => string;
    /** How long a permission prompt or question waits for an answer. 0 signals immediately. */
    readonly requestGraceMs?: number;
    readonly debounceMs?: number;
    readonly now?: () => number;
    readonly setTimeoutFn?: typeof setTimeout;
    readonly clearTimeoutFn?: typeof clearTimeout;
    readonly setIntervalFn?: typeof setInterval;
    readonly clearIntervalFn?: typeof clearInterval;
    readonly wait?: (milliseconds: number) => Promise<void>;
}
export interface Notifier {
    /** False when ntfy is not configured or unavailable: every method is a no-op. */
    readonly active: boolean;
    attention(event: AttentionEvent): Promise<void>;
    busy(sessionID: string): void;
    settle(requestID: string | undefined): void;
    dispose(): void;
}
export declare function createNotifier(deps: NotifierDeps): Notifier;
