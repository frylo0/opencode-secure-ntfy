import { type NtfyOptions } from "../../domain/options.js";
export interface ConfigDeps {
    readonly env?: NodeJS.ProcessEnv;
    readonly readFile?: (path: string) => string;
    readonly home?: string;
    readonly configDir?: string;
}
declare function hasOwn(object: Record<string, unknown>, key: string): boolean;
/**
 * Resolve the whole `options.ntfy` block.
 *
 * Returns the normalized config plus `warnings` (non-fatal, reported once at
 * startup) and `error` (fatal: ntfy is disabled with that reason).
 */
export declare function resolveNtfyOptions(raw?: unknown, deps?: ConfigDeps): NtfyOptions;
export type { NtfyOptions };
export { hasOwn };
