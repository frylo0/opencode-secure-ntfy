import type { RedactOptions, RedactRule } from "./redact.js";
export declare const FULL_TEXT = "{full}";
/** Title shown when the session has none (e.g. a brand-new session). */
export declare const TITLE_FALLBACK = "opencode";
export type TextSpec = string | false;
export type TitleSpec = string | false;
export interface EventSwitches {
    idle: boolean;
    fail: boolean;
    question: boolean;
    permission: boolean;
}
export interface ProjectFilters {
    include: string[];
    exclude: string[];
}
export interface SendOptions {
    texts: {
        question: TextSpec;
        permission: TextSpec;
        idle: TextSpec;
        fail: TextSpec;
    };
    btns: {
        question: boolean;
        permission: boolean;
    };
    title: TitleSpec;
    events: EventSwitches;
    redact: {
        rules: RedactRule[];
    };
    projects: ProjectFilters;
}
/** The whole normalized `options.ntfy` block. */
export interface NtfyOptions {
    configured: boolean;
    error: string | null;
    server: string;
    topic: string;
    authorization: string | null;
    actionsAuthorization: string | null;
    maxMessageBytes: number;
    priority: string | number | undefined;
    click: boolean;
    send: SendOptions;
    warnings: string[];
}
export interface SessionInfo {
    readonly title: string;
    readonly directory: string;
    readonly found: boolean;
}
export declare function hasOwn(object: unknown, key: string): boolean;
export declare function isRecord(value: unknown): value is Record<string, unknown>;
/**
 * Resolve the `send` sub-block. Returns the normalized options plus the
 * non-fatal warnings produced while compiling redaction rules.
 */
export declare function resolveSend(rawSend?: unknown): {
    send: SendOptions;
    warnings: string[];
};
/** Resolve a `*Text` value against the event's `{full}` content. */
export declare function resolveText(spec: TextSpec | null | undefined, full: unknown): string;
/** Basename of an absolute directory, `""` when there is nothing usable. */
export declare function projectName(directory: string | undefined): string;
/**
 * True when the title is derived from the session, so it may not exist yet
 * (OpenCode generates a new session's title asynchronously) and is worth
 * re-resolving before publishing. A literal title or `false` never is.
 */
export declare function titleUsesSession(spec: TitleSpec | null | undefined): boolean;
/**
 * Resolve the push title. `{session}` is the session title with `opencode` as
 * the fallback; `{project}` puts the session directory's basename in front of
 * the same chain.
 */
export declare function resolveNotificationTitle(spec: TitleSpec | null | undefined, session?: {
    sessionTitle?: string;
    directory?: string;
}): string;
/**
 * `allowed = matches(include) && !matches(exclude)`, matched against the
 * session's absolute directory. An unknown location is never filtered out.
 */
export declare function allowProject(projects: ProjectFilters | undefined, directory: string | undefined): boolean;
export declare function normalizeMaxBytes(value: unknown): number;
export type { RedactOptions };
