import { describe, expect, it, vi } from "vitest"
import NextAuth from "next-auth"
import Credentials from "next-auth/providers/credentials"
import { NextRequest } from "next/server"

/**
 * A real sign-in through Auth.js at both addresses: the browser at a StaffDrive address must be given a cookie it will
 * keep. Only the check of the password is replaced.
 */
const { handlers } = vi.hoisted(() => ({ handlers: {} as { GET?: unknown; POST?: unknown } }))
vi.mock("@/lib/auth", () => ({ handlers }))

vi.stubEnv("COOKIE_DOMAIN", ".leaddrivecrm.org")
vi.stubEnv("AUTH_URL", "https://app.leaddrivecrm.org")
Object.assign(handlers, NextAuth({
  secret: "x".repeat(40), trustHost: true, session: { strategy: "jwt" },
  providers: [Credentials({ credentials: { email: {}, password: {} }, authorize: async () => ({ id: "u1", email: "a@b.az" }) })],
  cookies: { sessionToken: { name: "__Secure-authjs.session-token", options: { httpOnly: true, sameSite: "lax", path: "/", secure: true, domain: process.env.COOKIE_DOMAIN } } },
}).handlers)

async function signInAt(host: string) {
  const { GET, POST } = await import("@/app/api/auth/[...nextauth]/route")
  const headers = { host, "x-forwarded-proto": "https", "x-forwarded-host": host }
  const csrf = await GET(new NextRequest(`https://${host}/api/auth/csrf`, { headers }), {})
  const cookie = csrf.headers.getSetCookie().map((line) => line.split(";")[0]).join("; ")
  const { csrfToken } = await csrf.json()
  const answer = await POST(new NextRequest(`https://${host}/api/auth/callback/credentials`, {
    method: "POST", headers: { ...headers, cookie, "content-type": "application/x-www-form-urlencoded", "x-auth-return-redirect": "1" },
    body: new URLSearchParams({ csrfToken, email: "a@b.az", password: "p", callbackUrl: `https://${host}/` }),
  }), {})
  return answer.headers.getSetCookie().find((line) => line.startsWith("__Secure-authjs.session-token=ey"))
}

describe("signing in", () => {
  it("leaves a session the browser keeps at each address", async () => {
    expect(await signInAt("numune.staffdrive.app")).toMatch(/Domain=\.staffdrive\.app/)
    expect(await signInAt("numune.leaddrive.app")).toMatch(/Domain=\.leaddrive\.app/)
    expect(await signInAt("numune.leaddrivecrm.org")).toMatch(/Domain=\.leaddrivecrm\.org/)
  })
})
