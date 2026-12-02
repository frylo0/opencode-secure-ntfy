import type { OwnershipStore } from "./ports.js";
export declare function processAlive(pid: number): boolean;
export interface OwnershipOptions {
    /** Maps a session (or subagent) id to its root session id. */
    readonly root: (sessionID: string) => string;
    /** Root session id this instance displays, or undefined. */
    readonly current: () => string | undefined;
    /** A live-synced shared store. */
    readonly store: OwnershipStore;
    readonly id?: string;
    readonly isAlive?: (key: string) => boolean;
    readonly setIntervalFn?: typeof setInterval;
    readonly clearIntervalFn?: typeof clearInterval;
    readonly intervalMs?: number;
}
export interface Ownership {
    owns(sessionID: string, options?: {
        claim?: boolean;
    }): boolean;
    publish(): void;
    dispose(): Promise<void> | void;
}
export declare function createOwnership({ root, current, store, id, isAlive, setIntervalFn, clearIntervalFn, intervalMs, }: OwnershipOptions): Ownership;
