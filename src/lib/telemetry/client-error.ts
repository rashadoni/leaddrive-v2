/**
 * A page that broke in somebody's browser, written to the server log.
 *
 * Until 2026-12-07 the error pages (src/app/error.tsx, src/app/global-error.tsx)
 * only wrote to the browser's own console: Sentry has no DSN on production, so
 * nothing left the browser. That morning a Zeytun employee got «Xəta baş verdi»
 * on /boards on every try while her colleagues worked, every request the page
 * made answered 200, and there was no trace of what had thrown anywhere — the
 * same data, rendered in tests, did not break.
 *
 * Now the error page sends one beacon to CLIENT_ERROR_URI and the server writes
 * one line to the web process's error log:
 *
 *   {"evt":"client_error","boundary":"app","host":"zeytun.leaddrivecrm.org","route":"/boards",
 *    "name":"TypeError","message":"Cannot read properties of undefined (reading 'id')",
 *    "stack":["at a (/_next/static/chunks/app/(dashboard)/boards/page-0121.js:1:2345)", …],
 *    "org":"…","user":"…"}
 *
 * The stack points into the minified chunk the release ships: read that file
 * on the server at the line and column to see which code it is.
 *
 * What it carries is what the error says about the code, not about customers:
 * the message and the first frames, shortened; the address without its query
 * string, with record ids as `:id` and secret link segments `[redacted]` (as
 * the page-speed beacon does, web-vitals.ts). Who it was is read by the server
 * from the session cookie, never taken from the body.
 *
 * Reading it on prod: `grep client_error /var/lib/leaddrive-v2-logs/error.log`.
 *
 * Pure module: imported by the error pages and by the route.
 */
import { normalizeVitalsRoute } from "@/lib/telemetry/web-vitals"
import { redactOpaquePathSegments } from "@/lib/opaque-path-redaction"

export const CLIENT_ERROR_URI = "/api/v1/public/client-error"

/** Which error page caught it: the app's own, or the one that replaces the root layout. */
export const CLIENT_ERROR_BOUNDARIES = ["app", "root"] as const
export type ClientErrorBoundary = (typeof CLIENT_ERROR_BOUNDARIES)[number]

const MAX_BEACON_BYTES = 8_192
const MAX_MESSAGE = 300
const MAX_NAME = 60
const MAX_DIGEST = 40
const MAX_FRAMES = 8
const MAX_FRAME = 240
const HOST = /^[a-z0-9.-]{1,120}(?::[0-9]{1,5})?$/i

export interface ClientErrorBeacon {
  boundary: ClientErrorBoundary
  host?: string
  route: string
  name: string
  message: string
  digest?: string
  stack: string[]
}

function oneLine(value: unknown, max: number): string {
  if (typeof value !== "string") return ""
  return value.replace(/\s+/g, " ").trim().slice(0, max)
}

/** A frame or a message names addresses: take off the origin and the query, and any secret segment. */
function withoutSecrets(text: string): string {
  return text
    .replace(/https?:\/\/[^/\s)]+/g, "")
    .replace(/\?[^\s):]*/g, "")
    // A frame ends its address with «:line:column», which would hide the last segment from the redaction.
    .replace(/(\/[^\s()]*?)((?::\d+){1,2})?(?=[\s)]|$)/g, (_match, path: string, position: string | undefined) => redactOpaquePathSegments(path) + (position ?? ""))
}

function stackFrames(stack: unknown): string[] {
  if (typeof stack !== "string") return []
  return stack
    .split("\n")
    .map((line) => line.trim())
    // The first line repeats the message; the frames are what follows it.
    .filter((line, index) => line.length > 0 && (index > 0 || /^at\s|@/.test(line)))
    .slice(0, MAX_FRAMES)
    .map((line) => withoutSecrets(line).slice(0, MAX_FRAME))
}

/** Parse and validate a beacon body; null for anything that is not one. */
export function parseClientErrorBeacon(text: string): ClientErrorBeacon | null {
  if (!text || text.length > MAX_BEACON_BYTES) return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const body = raw as Record<string, unknown>
  const boundary = CLIENT_ERROR_BOUNDARIES.find((value) => value === body.boundary)
  if (!boundary) return null
  const message = withoutSecrets(oneLine(body.message, MAX_MESSAGE))
  const name = oneLine(body.name, MAX_NAME).replace(/[^A-Za-z0-9_$.]/g, "") || "Error"
  const stack = Array.isArray(body.stack)
    ? body.stack.filter((frame): frame is string => typeof frame === "string").slice(0, MAX_FRAMES).map((frame) => withoutSecrets(oneLine(frame, MAX_FRAME)))
    : []
  if (!message && stack.length === 0) return null
  const beacon: ClientErrorBeacon = { boundary, route: normalizeVitalsRoute(body.route), name, message, stack }
  if (typeof body.host === "string" && HOST.test(body.host)) beacon.host = body.host.toLowerCase()
  const digest = oneLine(body.digest, MAX_DIGEST).replace(/[^A-Za-z0-9_-]/g, "")
  if (digest) beacon.digest = digest
  return beacon
}

export function clientErrorLogLine(beacon: ClientErrorBeacon, who: { org?: string | null; user?: string | null } = {}): string {
  return JSON.stringify({
    evt: "client_error",
    boundary: beacon.boundary,
    host: beacon.host,
    route: beacon.route,
    name: beacon.name,
    message: beacon.message,
    digest: beacon.digest,
    stack: beacon.stack,
    org: who.org ?? undefined,
    user: who.user ?? undefined,
  })
}

/** The body an error page sends — the error's own words and frames, already cut to what is kept. */
export function clientErrorBody(error: unknown, boundary: ClientErrorBoundary, location: { host: string; pathname: string }): string {
  const err = (error ?? {}) as { name?: unknown; message?: unknown; stack?: unknown; digest?: unknown }
  return JSON.stringify({
    boundary,
    host: location.host,
    route: location.pathname,
    name: oneLine(err.name, MAX_NAME),
    message: withoutSecrets(oneLine(typeof err.message === "string" ? err.message : String(error ?? ""), MAX_MESSAGE)),
    digest: oneLine(err.digest, MAX_DIGEST),
    stack: stackFrames(err.stack),
  })
}

/** Called by an error page once per error; never throws and never touches the page. */
export function reportClientError(error: unknown, boundary: ClientErrorBoundary): void {
  try {
    if (typeof window === "undefined") return
    const body = clientErrorBody(error, boundary, { host: window.location.host, pathname: window.location.pathname })
    // text/plain: a simple request, no preflight; delivered even if the person leaves at once.
    if (!navigator.sendBeacon?.(CLIENT_ERROR_URI, new Blob([body], { type: "text/plain" }))) {
      void fetch(CLIENT_ERROR_URI, { method: "POST", body, keepalive: true, headers: { "content-type": "text/plain" }, signal: AbortSignal.timeout(10_000) }).catch(() => {})
    }
  } catch {
    /* the report must never break the error page */
  }
}
