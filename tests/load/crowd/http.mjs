/** One person's connection to the site: cookies, an address of their own, and how long every answer took. */
import http from "node:http"
import { gunzipSync } from "node:zlib"

export const BASE = process.env.LOAD_SITE || ""
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) throw new Error("LOAD_SITE: a stand on this machine only, http://localhost:<port>")
const { hostname, port } = new URL(BASE)
const agent = new http.Agent({ keepAlive: true, maxSockets: Infinity, maxFreeSockets: 1000 })
export const TIMEOUT_MS = 30_000

export class Person {
  cookies = new Map()
  constructor(address, token = null) { this.address = address; this.token = token }

  /** Never throws: a broken connection or thirty seconds of silence is the answer 0. */
  send(path, { method = "GET", headers = {}, body, form, read = false } = {}) {
    const payload = form ? new URLSearchParams(form).toString() : body ? JSON.stringify(body) : null
    const began = performance.now()
    return new Promise((resolve) => {
      const done = (status, text = "") => { clearTimeout(timer); resolve({ status, ms: performance.now() - began, text }) }
      const request = http.request({ agent, hostname, port, path, method, headers: {
        "accept-encoding": "gzip", "x-real-ip": this.address, origin: BASE, ...headers,
        ...(this.cookies.size ? { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        ...(payload ? { "content-type": form ? "application/x-www-form-urlencoded" : "application/json", "content-length": Buffer.byteLength(payload) } : {}),
      } }, (response) => {
        for (const line of response.headers["set-cookie"] ?? []) { const pair = line.split(";")[0], cut = pair.indexOf("="); this.cookies.set(pair.slice(0, cut), pair.slice(cut + 1)) }
        const parts = []
        response.on("data", (part) => { if (read) parts.push(part) })
        response.on("end", () => { const raw = Buffer.concat(parts); done(response.statusCode, read ? (response.headers["content-encoding"] === "gzip" ? gunzipSync(raw) : raw).toString() : "") })
        response.on("error", () => done(0))
      })
      const timer = setTimeout(() => request.destroy(), TIMEOUT_MS)
      request.on("error", () => done(0))
      request.end(payload)
    })
  }

  /** The tab's open stream of events; closed by calling what it returns. */
  listen(path) {
    const request = http.get({ agent: false, hostname, port, path, headers: { accept: "text/event-stream", "x-real-ip": this.address, cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } }, (response) => { response.resume(); response.on("error", () => {}) })
    request.on("error", () => {})
    return () => request.destroy()
  }

  async signIn(email, password, organizationSlug) {
    const { csrfToken } = JSON.parse((await this.send("/api/auth/csrf", { read: true })).text)
    await this.send("/api/auth/callback/credentials", { method: "POST", form: { csrfToken, email, password, organizationSlug, redirect: "false", json: "true" } })
    const session = JSON.parse((await this.send("/api/auth/session", { read: true })).text || "null")
    if (session?.user?.email !== email) throw new Error(`${email} could not sign in`)
  }

  async signInPhone(email, password, organizationSlug) {
    const answer = await this.send("/api/v1/mtm/mobile/auth", { method: "POST", body: { email, password, organizationSlug }, read: true })
    const data = JSON.parse(answer.text || "{}")
    this.token = data.data?.token ?? data.token
    if (!this.token) throw new Error(`${email}: the phone could not sign in, ${answer.status} ${answer.text.slice(0, 200)}`)
  }
}
