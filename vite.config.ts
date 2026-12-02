import { defineConfig } from "vitest/config"

export default defineConfig({
  build: {
    target: "es2022",
    minify: false,
    sourcemap: true,
    lib: {
      entry: {
        tui: "src/tui.ts",
        server: "src/server.ts",
      },
      formats: ["es"],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      // Provided by the OpenCode runtime, never bundled.
      external: [/^node:/, "@opencode/plugin", "@opencode/plugin/tui"],
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
})
