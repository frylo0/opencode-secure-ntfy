// The notification runtime is TUI-only, but a server entry makes this package
// loadable from opencode.jsonc. OpenCode then loads the package's TUI part too
// and passes its configured options to that part.
import { Plugin } from "@opencode/plugin"

export default Plugin.define({
  id: "opencode-secure-ntfy",
  setup() {},
})
