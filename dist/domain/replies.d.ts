import type { FormFieldShape, PermissionRequest, Question } from "./attention.js";
export declare const REPLY_TAG_PATTERN: RegExp;
export interface ParsedPermissionReply {
    reply: "once" | "always" | "reject";
    message?: string;
}
export interface ParsedQuestionReply {
    reject?: boolean;
    answers?: string[][];
}
/** Parse a permission reply: "yes"/"always"/"no" (case-insensitive). */
export declare function parsePermissionReply(text: string | undefined): ParsedPermissionReply | null;
/**
 * Parse a question reply against the request's questions (a request can hold
 * several questions - a form - and must be answered in one go).
 *
 * Accepted shapes:
 *   - "skip" / "reject" / "cancel" to dismiss the request
 *   - single question: option number ("2"), option label, several numbers
 *     joined with "+" when multi-select ("1+3"), or free text when the
 *     question allows custom answers
 *   - multiple questions: one answer per question, comma-separated in order
 *     ("1,2" or "1+3,skip"); an empty part leaves that question unanswered
 */
export declare function parseQuestionReply(text: string | undefined, questions: readonly Question[]): ParsedQuestionReply | null;
export interface NotificationAction {
    readonly label: string;
    readonly body: string;
}
/**
 * Notification action buttons for a permission request: tapping one POSTs
 * "tag reply" to the topic, so the answer is routed back to this exact
 * request. "Always" is only offered when the request lists patterns to
 * persist.
 */
export declare function permissionActions(request: PermissionRequest, tag: string): NotificationAction[];
/**
 * Notification action buttons for a question: one button per option, posting
 * "tag number". Only single questions get buttons (forms and multi-select need
 * a typed reply), and ntfy allows at most three buttons.
 */
export declare function questionActions(questions: readonly Question[], tag: string): NotificationAction[];
/**
 * Turn the reply channel's per-question answer arrays into the keyed answer
 * object a V2 form expects, using the field order from the original form.
 */
export declare function answersToForm(answers: readonly (readonly string[])[], fields: readonly FormFieldShape[]): Record<string, string | number | boolean | string[]>;
