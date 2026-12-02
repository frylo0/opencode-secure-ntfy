import type { Plugin } from "@opencode/plugin/tui";
/** The TUI context type without importing the SDK's internal type path. */
export type TuiContext = Parameters<Parameters<typeof Plugin.define>[0]["setup"]>[0];
