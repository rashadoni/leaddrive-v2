/**
 * What every screen really asks the server: opened once in a browser on a quiet stand and written down, with what waited for
 * what. The crowd (crowd.mjs) repeats exactly that, so the load is the screens' own and a changed screen changes the test.
 *
 *   LOAD_SITE=http://localhost:<port> LOAD_PASSWORD=… node tests/load/crowd/record.mjs <screens.json>
 */
import { writeFileSync } from "node:fs"
import { chromium } from "playwright"
import { BASE } from "./http.mjs"
import { addressOf, boardId, emailOf, officeRole, OFFICE, SLUG } from "./names.mjs"

const SCREENS = { board: `/boards/${boardId(0)}`, mine: "/boards/mine", dashboard: "/dashboard", inbox: "/inbox", finance: "/finance", bank: "/finance/bank", map: "/mtm/map" }
const MANAGERS_ONLY = ["finance", "bank", "map"]
const QUIET = "/tickets"
const KEEP = /^(accept|rsc|next-.*|x-(?!real-ip|forwarded).*|content-type)$/
const wait = (ms) => new Promise((done) => setTimeout(done, ms))

const browser = await chromium.launch()
const out = {}, skipped = {}
for (const role of ["manager", "sales"]) {
  const who = Array.from({ length: OFFICE }, (_, i) => i).find((i) => officeRole(i) === role && i > 1)
  const context = await browser.newContext({ serviceWorkers: "block", locale: "az", timezoneId: "Asia/Baku", viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-real-ip": addressOf(900 + who) } })
  const { csrfToken } = await (await context.request.get(`${BASE}/api/auth/csrf`)).json()
  await context.request.post(`${BASE}/api/auth/callback/credentials`, { headers: { origin: BASE }, form: { csrfToken, email: emailOf("office", who), password: process.env.LOAD_PASSWORD, organizationSlug: SLUG, redirect: "false", json: "true" } })
  const page = await context.newPage()
  let rows = null, last = 0
  const open = new Map()
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (!rows || url.origin !== BASE || !["document", "fetch", "xhr"].includes(request.resourceType())) return
    if (/^\/(_next\/|api\/v1\/shell\/events|api\/help-videos)/.test(url.pathname) || /\.\w{2,5}$/.test(url.pathname)) return
    const name = `${request.method()} ${url.pathname}`
    if (request.method() !== "GET") { skipped[name] = (skipped[name] ?? 0) + 1; return }
    const row = { path: url.pathname + url.search, headers: Object.fromEntries(Object.entries(request.headers()).filter(([key]) => KEEP.test(key))), from: performance.now(), to: Infinity }
    rows.push(row); open.set(request, row); last = performance.now()
  })
  const ended = async (request) => { const row = open.get(request); if (!row) return; open.delete(request); row.to = last = performance.now(); row.status = (await request.response().catch(() => null))?.status() ?? 0 }
  page.on("requestfinished", ended); page.on("requestfailed", ended)
  const settled = async () => { const until = performance.now() + 60_000; last = performance.now(); while (performance.now() < until && (open.size || performance.now() - last < 3000)) await wait(100) }

  for (const [screen, href] of Object.entries(SCREENS)) {
    if (role === "sales" && MANAGERS_ONLY.includes(screen)) continue
    await page.goto(BASE + href); await wait(5000) // the first opening loads the program's own code
    for (const way of ["whole", "inside"]) {
      if (way === "inside") { await page.goto(BASE + QUIET); await wait(4000) }
      rows = []; open.clear()
      if (way === "whole") await page.goto(BASE + href); else await page.evaluate((to) => window.next.router.push(to), href)
      await settled()
      const seen = rows; rows = null
      const good = seen.filter((row) => row.status >= 200 && row.status < 300)
      const bad = seen.filter((row) => !good.includes(row)).map((row) => `${row.status} ${row.path.slice(0, 90)}`)
      if (new URL(page.url()).pathname !== href) throw new Error(`${role} ${screen}: the browser ended on ${page.url()}`)
      if (good.length < 2) throw new Error(`${role} ${screen} ${way}: only ${good.length} requests, the screen did not open`)
      out[`${role}/${screen}/${way}`] = good.map((row) => ({ path: row.path, headers: row.headers, after: good.flatMap((other, i) => (other.to <= row.from ? [i] : [])) }))
      console.log(`${role} ${screen} ${way}: ${good.length} requests, ${Math.round(Math.max(...good.map((r) => r.to)) - good[0].from)} ms alone${bad.length ? `; left out: ${bad.join(", ")}` : ""}`)
      if (way === "whole" && role === "manager") for (const row of good) console.log(`    ${Math.round(row.to - row.from)} ms ${row.path.slice(0, 130)}`)
    }
  }
  await context.close()
}
await browser.close()
console.log("not repeated, they write:", skipped)
writeFileSync(process.argv[2], JSON.stringify(out))
