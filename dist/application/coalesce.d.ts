import type { LocationLike } from "../domain/attention.js";
import type { NtfySendResult } from "./ports.js";
export interface LateTitle {
    readonly sessionID: string;
    readonly location?: LocationLike;
}
export interface PushItem {
    readonly title?: string;
    readonly message?: string;
    readonly priority?: string | number;
    readonly tags?: readonly string[];
    readonly markdown?: boolean;
    /** A provisional title that must be re-resolved before publishing. */
    readonly lateTitle?: LateTitle;
}
export interface CoalescedPush {
    readonly title?: string;
    readonly message?: string;
    readonly priority?: string | number;
    readonly tags?: readonly string[];
    readonly markdown?: boolean;
    readonly lateTitle?: LateTitle;
}
export interface PushCoalescer {
    push(item: PushItem): void;
    flush(): Promise<void>;
    stop(): void;
}
export interface CoalescerOptions {
    readonly send: (item: CoalescedPush) => Promise<NtfySendResult>;
    readonly onSent?: (result: NtfySendResult) => void;
    readonly batchMs?: number;
    readonly dedupeMs?: number;
    readonly maxBytes?: number;
    readonly now?: () => number;
    readonly setTimeoutFn?: typeof setTimeout;
    readonly clearTimeoutFn?: typeof clearTimeout;
}
export declare function createPushCoalescer({ send, onSent, batchMs, dedupeMs, maxBytes, now, setTimeoutFn, clearTimeoutFn, }: CoalescerOptions): PushCoalescer;
