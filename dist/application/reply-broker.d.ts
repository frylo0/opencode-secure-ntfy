import type { FormFieldShape, Question } from "../domain/attention.js";
import type { NtfyPort } from "./ports.js";
import type { ReplyPort, ToastPort } from "./ports.js";
export interface BrokerRequest {
    readonly kind: "permission" | "question";
    readonly requestID: string;
    readonly sessionID: string;
    readonly permission?: string;
    readonly questions: readonly Question[];
    readonly fields: readonly FormFieldShape[];
    readonly tag: string;
}
export interface ReplyBrokerOptions {
    readonly ntfy: NtfyPort;
    readonly reply: ReplyPort;
    readonly onToast?: ToastPort;
    readonly now?: () => number;
    readonly setIntervalFn?: typeof setInterval;
    readonly clearIntervalFn?: typeof clearInterval;
    /** Resolves the title of a session for confirmation pushes; best effort. */
    readonly getSessionTitle?: (sessionID: string) => Promise<string>;
}
export interface ReplyBroker {
    /** Register a request before publishing it. */
    track(request: BrokerRequest, options?: {
        published?: boolean;
    }): void;
    /** Confirm a pre-registered request's publish succeeded. */
    markPublished(requestID: string): void;
    /** Drop a request that was answered or dismissed elsewhere. */
    resolve(requestID: string | undefined): void;
    /** Drop all requests of a session (it went busy, so they are settled). */
    clearSession(sessionID: string): void;
    stop(): void;
}
export declare function createReplyBroker({ ntfy, reply, onToast, now, setIntervalFn, clearIntervalFn, getSessionTitle, }: ReplyBrokerOptions): ReplyBroker;
