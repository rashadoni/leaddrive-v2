// @vitest-environment jsdom
/**
 * A page that broke in somebody's browser reaches the server log
 * (src/lib/telemetry/client-error.ts).
 *
 * 2026-12-07: a Zeytun employee got «Xəta baş verdi» on /boards on every try,
 * every request answered 200, and nothing anywhere said what had thrown — the
 * error page wrote only to her own browser's console, and Sentry has no DSN on
 * production. These cases run the real error page, the real beacon body, the
 * real route and the line it writes.
 */
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const session = vi.hoisted(() => ({ value: null as unknown, fails: false }))
vi.mock("@/lib/auth", () => ({
  auth: async () => {
    if (session.fails) throw new Error("no session store")
    return session.value
  },
}))

import { NextRequest } from "next/server"
import AppError from "@/app/error"
import { POST } from "@/app/api/v1/public/client-error/route"
import { CLIENT_ERROR_URI, clientErrorBody, clientErrorLogLine, parseClientErrorBeacon } from "@/lib/telemetry/client-error"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** An error as Chrome hands it to an error page in a production build. */
function chromeError(): Error & { digest?: string } {
  const error = new TypeError("Cannot read properties of undefined (reading 'id')") as TypeError & { digest?: string }
  error.stack = [
    "TypeError: Cannot read properties of undefined (reading 'id')",
    "    at a (https://zeytun.leaddrivecrm.org/_next/static/chunks/app/(dashboard)/boards/page-0121ea488b4d833e.js:1:2345)",
    "    at b (https://zeytun.leaddrivecrm.org/_next/static/chunks/74307-3f3ca01cd66b6ec2.js?dpl=abc:1:999)",
    "    at c (https://zeytun.leaddrivecrm.org/share/location/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-:1:1)",
  ].join("\n")
  error.digest = "1234567890"
  return error
}

function post(body: string, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) {
  return POST(new NextRequest(new URL(CLIENT_ERROR_URI, "https://zeytun.leaddrivecrm.org"), { method: "POST", body, headers }))
}

let logged: string[]
beforeEach(() => {
  logged = []
  session.value = { user: { id: "user-1", organizationId: "org-1" } }
  session.fails = false
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => { logged.push(args.map(String).join(" ")) })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("the beacon an error page sends", () => {
  it("keeps what the error says about the code and leaves the addresses' secrets behind", () => {
    const beacon = parseClientErrorBeacon(clientErrorBody(chromeError(), "app", { host: "zeytun.leaddrivecrm.org", pathname: "/boards/cmw5jgof90005kpb73odjmw9g" }))
    expect(beacon).toEqual({
      boundary: "app",
      host: "zeytun.leaddrivecrm.org",
      route: "/boards/:id",
      name: "TypeError",
      message: "Cannot read properties of undefined (reading 'id')",
      digest: "1234567890",
      stack: [
        "at a (/_next/static/chunks/app/(dashboard)/boards/page-0121ea488b4d833e.js:1:2345)",
        "at b (/_next/static/chunks/74307-3f3ca01cd66b6ec2.js:1:999)",
        "at c (/share/location/[redacted]:1:1)",
      ],
    })
  })

  it("is not taken when it is not one", () => {
    expect(parseClientErrorBeacon("")).toBeNull()
    expect(parseClientErrorBeacon("{")).toBeNull()
    expect(parseClientErrorBeacon("[]")).toBeNull()
    expect(parseClientErrorBeacon(JSON.stringify({ boundary: "evil", message: "x" }))).toBeNull()
    expect(parseClientErrorBeacon(JSON.stringify({ boundary: "app" }))).toBeNull()
    expect(parseClientErrorBeacon(JSON.stringify({ boundary: "app", message: "x".repeat(9000) }))).toBeNull()
  })

  it("cuts a long message and an odd host", () => {
    const beacon = parseClientErrorBeacon(JSON.stringify({ boundary: "root", message: `a\\n${"b".repeat(400)}`, host: "<script>", name: "Type Error!" }))
    expect(beacon?.message).toHaveLength(300)
    expect(beacon?.host).toBeUndefined()
    expect(beacon?.name).toBe("TypeError")
    expect(beacon?.route).toBe("/")
  })
})

describe("POST /api/v1/public/client-error", () => {
  it("writes one line, with who it was read from the session", async () => {
    const res = await post(clientErrorBody(chromeError(), "app", { host: "zeytun.leaddrivecrm.org", pathname: "/boards" }))
    expect(res.status).toBe(204)
    expect(logged).toHaveLength(1)
    const line = JSON.parse(logged[0])
    expect(line).toMatchObject({ evt: "client_error", boundary: "app", host: "zeytun.leaddrivecrm.org", route: "/boards", name: "TypeError", org: "org-1", user: "user-1" })
    expect(line.stack[0]).toContain("boards/page-0121ea488b4d833e.js:1:2345")
  })

  it("does not take who it was from the body", async () => {
    session.value = null
    const body = JSON.stringify({ ...JSON.parse(clientErrorBody(chromeError(), "app", { host: "a.example", pathname: "/x" })), user: "someone-else", org: "other-org" })
    await post(body)
    const line = JSON.parse(logged[0])
    expect(line.user).toBeUndefined()
    expect(line.org).toBeUndefined()
  })

  it("still writes the line when the session cannot be read", async () => {
    session.fails = true
    await post(clientErrorBody(chromeError(), "root", { host: "a.example", pathname: "/x" }))
    expect(JSON.parse(logged[0])).toMatchObject({ evt: "client_error", boundary: "root" })
  })

  it("drops a report sent from another site", async () => {
    const res = await post(clientErrorBody(chromeError(), "app", { host: "a.example", pathname: "/x" }), { "sec-fetch-site": "cross-site" })
    expect(res.status).toBe(204)
    expect(logged).toHaveLength(0)
  })
})

describe("the app's error page", () => {
  it("sends the error it shows to the server once", async () => {
    const sent: Array<{ url: string; body: string }> = []
    const sendBeacon = vi.fn((url: string, data: Blob) => {
      void data.text().then((body) => sent.push({ url, body }))
      return true
    })
    Object.defineProperty(navigator, "sendBeacon", { value: sendBeacon, configurable: true })
    window.history.replaceState(null, "", "/boards")
    const container = document.createElement("div")
    document.body.appendChild(container)
    const root = createRoot(container)
    const error = chromeError()
    await act(async () => { root.render(createElement(AppError, { error, reset: () => {} })) })
    await act(async () => { root.render(createElement(AppError, { error, reset: () => {} })) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })

    expect(container.textContent).toContain("Xəta baş verdi")
    expect(sendBeacon).toHaveBeenCalledTimes(1)
    expect(sent[0].url).toBe(CLIENT_ERROR_URI)
    const beacon = parseClientErrorBeacon(sent[0].body)
    expect(beacon).toMatchObject({ boundary: "app", route: "/boards", name: "TypeError", message: "Cannot read properties of undefined (reading 'id')" })
    expect(JSON.parse(clientErrorLogLine(beacon!, { user: "u" }))).toMatchObject({ evt: "client_error", user: "u" })
    await act(async () => { root.unmount() })
  })
})
