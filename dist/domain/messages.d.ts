import type { PermissionRequest, Question } from "./attention.js";
export declare function questionHint(questions: readonly Question[]): string;
/**
 * Build the markdown push body for a question request (a form or a single
 * question). `maxBytes` caps the body (ntfy counts bytes, not chars); `hint`
 * adds the "how to reply" line only when the push carries reply buttons.
 */
export declare function formatQuestionMessage(questions: readonly Question[], agentText: string, { maxBytes, hint }?: {
    maxBytes?: number;
    hint?: boolean;
}): string;
/** Build the markdown push body for a permission request. */
export declare function formatPermissionMessage(request: PermissionRequest, agentText: string, { maxBytes, hint }?: {
    maxBytes?: number;
    hint?: boolean;
}): string;
/** Build the push body for a completed task: the agent's last message. */
export declare function formatIdleMessage(agentText: string, maxBytes?: number): string;
