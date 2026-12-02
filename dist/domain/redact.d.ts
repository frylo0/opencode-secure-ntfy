export interface RedactRule {
    readonly pattern: RegExp;
    readonly replacement: string;
    readonly literal: boolean;
}
export interface CompiledRedact {
    readonly rules: RedactRule[];
    readonly warnings: string[];
}
export interface RedactOptions {
    readonly presets?: Readonly<Record<string, string>>;
    readonly patterns?: Readonly<Record<string, string>>;
}
/**
 * Split a `/source/flags` key. The closing slash is the last unescaped one, so
 * a regex containing `\/` parses as expected.
 */
export declare function parsePatternKey(key: string): {
    source?: string;
    flags?: string;
    error?: string;
};
/**
 * Compile a `redact` block into an ordered rule list.
 */
export declare function compileRedact(raw?: unknown): CompiledRedact;
/** Apply the compiled rules to a string. `$` is never special in presets. */
export declare function applyRedact(text: unknown, rules: readonly RedactRule[] | undefined): string;
