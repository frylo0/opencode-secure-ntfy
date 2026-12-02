import type { LocationLike } from "../domain/attention.js";
export type ToastVariant = "info" | "success" | "warning" | "error";
/** User-visible, non-fatal feedback (warnings, push failures). */
export type ToastPort = (message: string, variant?: ToastVariant) => void;
export interface NtfyAction {
    readonly label: string;
    readonly body: string;
}
export interface NtfySendInput {
    readonly title?: string;
    readonly message?: string;
    readonly priority?: string | number;
    readonly tags?: readonly string[];
    readonly markdown?: boolean;
    readonly actions?: readonly NtfyAction[];
    readonly click?: string;
}
export interface NtfySendResult {
    readonly ok: boolean;
    readonly skipped?: boolean;
    readonly error?: string;
}
export interface NtfyMessage {
    readonly id?: string;
    readonly event?: string;
    readonly message?: string;
}
export interface NtfyPollResult {
    readonly ok: boolean;
    readonly skipped?: boolean;
    readonly error?: string;
    readonly messages: readonly NtfyMessage[];
    readonly lastId?: string | null;
}
export interface NtfyPort {
    readonly available: boolean;
    readonly configured: boolean;
    readonly reason: string | null;
    /** Web view of the reply topic, used as the notification Click URL. */
    readonly replyUrl?: string;
    send(input: NtfySendInput): Promise<NtfySendResult>;
    poll(input: {
        since?: string | null;
    }): Promise<NtfyPollResult>;
}
export interface SessionSnapshot {
    readonly title: string;
    readonly directory: string;
    readonly found: boolean;
}
export interface SessionPort {
    /** Title and directory of a session, best effort. */
    info(sessionID: string): Promise<SessionSnapshot>;
    /** Text of the newest assistant message, empty string if none. */
    lastAgentText(sessionID: string): Promise<string>;
    /** A subagent reports back to its parent and never signals on its own. */
    isSubagent(sessionID: string): boolean;
    /** True while a direct child (a background subagent) is still running. */
    hasRunningChild(sessionID: string): boolean;
}
export interface PermissionReplyInput {
    readonly sessionID: string;
    readonly requestID: string;
    readonly reply: "once" | "always" | "reject";
    readonly message?: string;
}
export interface QuestionAnswerInput {
    readonly sessionID: string;
    readonly formID: string;
    readonly answer: Readonly<Record<string, string | number | boolean | readonly string[]>>;
}
export interface QuestionRejectInput {
    readonly sessionID: string;
    readonly formID: string;
}
/** Delivers reply-channel answers back into OpenCode. */
export interface ReplyPort {
    permission(input: PermissionReplyInput): Promise<void>;
    answerQuestion(input: QuestionAnswerInput): Promise<void>;
    rejectQuestion(input: QuestionRejectInput): Promise<void>;
}
export interface OwnershipInstance {
    readonly session: string | null;
}
export interface OwnershipState {
    instances: Record<string, OwnershipInstance>;
    viewers: Record<string, string>;
}
export type OwnershipStore = readonly [
    state: OwnershipState,
    update: (mutation: (draft: OwnershipState) => void) => Promise<void>
];
/** Session directory carried by an event; used when the store has no record. */
export type { LocationLike };
