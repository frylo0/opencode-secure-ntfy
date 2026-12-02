// Resolved ntfy options.
//
// `options.ntfy` (raw JSON) is read once at startup and normalized into the
// shape the push assembly uses. This adapter resolves the IO half - inline /
// file / environment secrets and HTTP Basic auth - then hands the pure
// normalization to the domain layer.
//
// Secrets resolve inline -> File -> Env. A configured but unreadable/empty
// file disables ntfy with an error instead of silently falling back to the
// environment.

import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import {
  isRecord,
  normalizeMaxBytes,
  resolveSend,
  type NtfyOptions,
} from "../../domain/options.js"

const DEFAULT_SERVER = "https://ntfy.sh"

export interface ConfigDeps {
  readonly env?: NodeJS.ProcessEnv
  readonly readFile?: (path: string) => string
  readonly home?: string
  readonly configDir?: string
}

function isSet(value: unknown): boolean {
  return value !== undefined && value !== null
}

function hasOwn(object: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function globalConfigDir(deps: ConfigDeps): string {
  const env = deps.env ?? process.env
  if (deps.configDir) return deps.configDir
  if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, "opencode")
  return join(deps.home ?? homedir(), ".config", "opencode")
}

/**
 * Resolve a configured file path the same way OpenCode's `{file:...}`
 * substitution does: `~/` against home, absolute as-is, relative against
 * the global OpenCode config directory.
 */
function resolveConfigPath(path: string, deps: ConfigDeps): string {
  const home = deps.home ?? homedir()
  if (path === "~") return home
  if (path.startsWith("~/")) return join(home, path.slice(2))
  if (isAbsolute(path)) return path
  return join(globalConfigDir(deps), path)
}

/**
 * Resolve a `name` / `nameFile` / `nameEnv` triple. Returns `{ value }` when
 * set, `{ error }` when configured but unusable, `{}` when not configured.
 */
function resolveSource(
  raw: Record<string, unknown>,
  name: string,
  label: string,
  deps: ConfigDeps,
): { value?: string; error?: string } {
  const env = deps.env ?? process.env
  if (isSet(raw[name])) return { value: String(raw[name]) }

  const fileKey = `${name}File`
  if (isSet(raw[fileKey])) {
    const configured = String(raw[fileKey])
    const path = resolveConfigPath(configured, deps)
    try {
      const read = deps.readFile ?? ((file: string) => readFileSync(file, "utf8"))
      const text = read(path).trim()
      if (!text) return { error: `ntfy ${label} file ${configured} is empty` }
      return { value: text }
    } catch (err) {
      return {
        error: `cannot read ntfy ${label} file ${configured} (${errorCode(err)})`,
      }
    }
  }

  const envKey = `${name}Env`
  if (isSet(raw[envKey])) {
    const variable = String(raw[envKey])
    const text = env[variable]
    if (text == null || text.trim() === "") {
      return { error: `environment variable ${variable} (ntfy ${label}) is not set` }
    }
    return { value: text.trim() }
  }

  return {}
}

/**
 * `user:password` for HTTP Basic auth, from `basicAuth` (inline),
 * `basicAuthFile` (path) or `basicAuthEnv` (environment variable name).
 */
function resolveBasicAuth(
  raw: Record<string, unknown>,
  deps: ConfigDeps,
): { authorization?: string; error?: string } {
  const env = deps.env ?? process.env
  let value: string | undefined
  if (raw.basicAuth) {
    value = String(raw.basicAuth)
  } else if (raw.basicAuthFile) {
    const configured = String(raw.basicAuthFile)
    try {
      const read = deps.readFile ?? ((file: string) => readFileSync(file, "utf8"))
      value = read(resolveConfigPath(configured, deps))
    } catch (err) {
      return {
        error: `cannot read ntfy basic auth file ${configured} (${errorCode(err)})`,
      }
    }
  } else if (raw.basicAuthEnv) {
    const variable = String(raw.basicAuthEnv)
    value = env[variable]
    if (!value) return { error: `environment variable ${variable} (ntfy login) is not set` }
  } else {
    return {}
  }

  const text = String(value).trim()
  if (!text) return { error: "ntfy basic auth is empty" }
  if (!text.includes(":")) return { error: "ntfy basic auth must be user:password" }
  return { authorization: `Basic ${Buffer.from(text, "utf8").toString("base64")}` }
}

function normalizePriority(value: unknown): string | number | undefined {
  if (typeof value === "number" || typeof value === "string") return value
  return undefined
}

/**
 * Resolve the whole `options.ntfy` block.
 *
 * Returns the normalized config plus `warnings` (non-fatal, reported once at
 * startup) and `error` (fatal: ntfy is disabled with that reason).
 */
export function resolveNtfyOptions(raw: unknown = {}, deps: ConfigDeps = {}): NtfyOptions {
  const env = deps.env ?? process.env
  const input: Record<string, unknown> = isRecord(raw) ? raw : {}
  const { send, warnings } = resolveSend(input.send)

  const options: NtfyOptions = {
    configured: false,
    error: null,
    server: DEFAULT_SERVER,
    topic: "",
    authorization: null,
    actionsAuthorization: null,
    maxMessageBytes: normalizeMaxBytes(input.maxMessageBytes),
    priority: normalizePriority(input.priority),
    click: input.click !== false,
    send,
    warnings,
  }

  const topicConfigured =
    isSet(input.topic) || isSet(input.topicFile) || isSet(input.topicEnv)
  options.configured = topicConfigured
  if (!topicConfigured) return options

  const tokenEnv = isSet(input.tokenEnv) ? String(input.tokenEnv) : undefined
  // A configured token whose variable is missing is reported explicitly
  // instead of surfacing as a confusing 401 from the server probe.
  if (tokenEnv !== undefined && !env[tokenEnv]) {
    options.error = `environment variable ${tokenEnv} (ntfy token) is not set`
  }

  const topic = resolveSource(input, "topic", "topic", deps)
  if (topic.error) {
    options.error = options.error ?? topic.error
  } else {
    const value = String(topic.value ?? "").trim()
    if (!value) options.error = options.error ?? "ntfy topic is empty"
    else options.topic = value
  }

  const server = resolveSource(input, "server", "server", deps)
  if (server.error) {
    options.error = options.error ?? server.error
  } else {
    const value = String(server.value ?? "").trim()
    if (value) options.server = value.replace(/\/+$/, "")
  }

  const basic = resolveBasicAuth(input, deps)
  if (basic.error) {
    options.error = options.error ?? basic.error
  } else if (basic.authorization) {
    options.authorization = basic.authorization
  } else if (tokenEnv && env[tokenEnv]) {    options.authorization = `Bearer ${env[tokenEnv]}`
  }

  // Buttons embed credentials so a tap can publish to the reply topic.
  // `actionsTokenEnv` optionally names a separate, restricted token for them.
  if (isSet(input.actionsTokenEnv)) {
    const variable = String(input.actionsTokenEnv)
    const token = env[variable]
    if (!token) {
      options.error =
        options.error ?? `environment variable ${variable} (ntfy actions token) is not set`
    } else {
      options.actionsAuthorization = `Bearer ${token}`
    }
  }
  if (!options.actionsAuthorization) options.actionsAuthorization = options.authorization

  return options
}

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    return String((error as { code?: unknown }).code || "error")
  }
  if (error instanceof Error) return error.message
  return String(error)
}

export type { NtfyOptions }
export { hasOwn }
