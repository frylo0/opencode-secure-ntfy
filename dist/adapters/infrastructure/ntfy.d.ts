import type { NtfyOptions } from "../../domain/options.js";
import type { NtfyPort } from "../../application/ports.js";
/**
 * Fetch with a timeout that covers the whole request: headers AND body. A
 * plain `fetch()` only resolves once headers arrive; clearing the timer
 * then would let a server that stalls mid-body hang the caller forever.
 */
export declare function fetchWithTimeout<T>(url: string, options: RequestInit, timeoutMs: number, fetchImpl: typeof fetch, read?: (response: Response) => Promise<T>): Promise<T>;
export interface CreateNtfyOptions {
    readonly config: NtfyOptions;
    readonly replyTopic?: string;
    readonly fetchImpl?: typeof fetch;
}
export declare function createNtfy({ config, replyTopic, fetchImpl, }: CreateNtfyOptions): Promise<NtfyPort>;
