/**
 * The crowd: seven in ten people on the site, three in ten with the field application, more of them step by step.
 *
 *   LOAD_SITE=… LOAD_PASSWORD=… LOAD_STEPS=10,25,50,100,200 LOAD_STEP_SECONDS=300 \
 *     node tests/load/crowd/crowd.mjs <screens.json> <folder for the results>
 *
 * A person opens a screen, waits for everything on it, looks at it for 20–70 seconds and opens the next one; an open tab
 * keeps its stream of events and asks for notices and calls every two minutes. A phone sends its place every 30 seconds
 * and begins and ends a visit every five minutes. The first minute of a step is people coming in and is not counted.
 */
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import os from "node:os"
import { BASE, Person } from "./http.mjs"
import { addressOf, AGENTS, agentId, boardId, BOARDS, customerAt, customerId, emailOf, OFFICE, officeRole, SLUG } from "./names.mjs"

const [screensFile, folder] = process.argv.slice(2)
const screens = JSON.parse(readFileSync(screensFile, "utf8"))
const STEPS = (process.env.LOAD_STEPS || "5").split(",").map(Number)
const SECONDS = Number(process.env.LOAD_STEP_SECONDS || 90)
const COMING = Math.min(60, SECONDS / 3)
const SITE_PID = process.env.LOAD_SITE_PID
const PASSWORD = process.env.LOAD_PASSWORD
const TRIAL = process.env.LOAD_TRIAL === "1"
if (!STEPS.every((n) => Number.isInteger(n) && n > 0 && Math.round(n * 0.7) <= OFFICE && Math.round(n * 0.3) <= AGENTS)) throw new Error(`LOAD_STEPS: up to ${OFFICE + AGENTS} people`)

/** How often a screen is opened: what people opened on the site on 23–31 December 2026. Money and the map are not for sellers. */
const SHARE = { board: 34, mine: 14, dashboard: 12, inbox: 12, finance: 9, bank: 6, map: 8 }
const NAMES = { board: "Доска", mine: "Мои задачи", dashboard: "Главная", inbox: "Входящие", finance: "Финансы", bank: "Банк", map: "Карта агентов", place: "Телефон: координаты", pull: "Телефон: синхронизация", visit: "Телефон: визит", notices: "Телефон: уведомления", start: "Телефон: начало дня" }

let step = 0, counting = false, over = false
const samples = [] // { step, what: "screen" | "request", name, ms, ok, status }
const recent = []
const broken = new Map(), happened = new Set()
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const between = (a, b) => a + Math.random() * (b - a)
const plain = (path) => path.split("?")[0].replace(/load-[a-z]+(-\d+)+/g, ":id")

function note(name, answer, good = answer.status >= 200 && answer.status < 300) {
  recent.push({ at: performance.now(), ms: answer.ms, ok: good })
  if (!good) { const key = `${answer.status} ${name}`; broken.set(key, (broken.get(key) ?? 0) + 1) }
  if (good) happened.add(name)
  if (counting) samples.push({ step, what: "request", name, ms: answer.ms, ok: good })
  return good
}
async function ask(person, name, path, options) { const answer = await person.send(path, options); note(name, answer); return answer }

/** The requests of a screen, each when those it waited for in the browser are answered. */
async function openScreen(person, recorded, swap) {
  const counted = counting, at = step, began = performance.now(), answers = []
  let ok = true
  for (const row of recorded) answers.push(Promise.all(row.after.map((i) => answers[i])).then(async () => {
    const path = swap(row.path)
    ok = note(`GET ${plain(path)}`, await person.send(path, { headers: row.headers })) && ok
  }))
  await Promise.all(answers)
  return { step: at, counted, ms: performance.now() - began, ok }
}
function keep(name, { step: at, counted, ms, ok }) { if (counted) samples.push({ step: at, what: "screen", name, ms, ok }) }

async function onTheSite(i, person) {
  const role = officeRole(i) === "sales" ? "sales" : "manager"
  const choice = Object.keys(SHARE).filter((name) => screens[`${role}/${name}/whole`])
  const total = choice.reduce((sum, name) => sum + SHARE[name], 0)
  person.listen("/api/v1/shell/events")
  const polls = setInterval(() => { if (!over) for (const path of ["/api/v1/notifications", "/api/v1/calls/active"]) void ask(person, `GET ${path}`, path) }, 120_000)
  for (let first = true; !over; first = false) {
    let left = Math.random() * total
    const name = choice.find((one) => (left -= SHARE[one]) < 0) ?? choice[0]
    const board = boardId(Math.floor(Math.random() * BOARDS))
    const swap = (path) => path.replaceAll(boardId(0), board)
    // The first screen of the day and one in five later ones load the whole page, the rest are opened from the menu.
    keep(name, await openScreen(person, screens[`${role}/${name}/${first || Math.random() < 0.2 ? "whole" : "inside"}`], swap))
    // An open map asks where everybody is every thirty seconds.
    const again = name === "map" ? setInterval(() => void ask(person, "GET /api/v1/mtm/locations", "/api/v1/mtm/locations"), 30_000) : undefined
    await sleep(between(8_000, 25_000))
    if (!over && (name === "mine" || name === "board") && (TRIAL || Math.random() < 0.4)) {
      const task = `load-task-${i + OFFICE * Math.floor(Math.random() * 50)}`
      await ask(person, "PATCH /api/v1/tasks/:id", `/api/v1/tasks/${task}`, { method: "PATCH", body: { priority: Math.random() < 0.5 ? "high" : "medium" } })
    }
    await sleep(between(12_000, 45_000))
    clearInterval(again)
  }
  clearInterval(polls)
}

async function inTheField(i, person) {
  const timed = async (name, work) => { const at = { step, counted: counting }, began = performance.now(), ok = await work(); keep(name, { ...at, ms: performance.now() - began, ok }) }
  const good = (answer) => answer.status >= 200 && answer.status < 300
  let here = customerAt(i), since = null, count = 0, stop = 0
  const pull = async () => {
    const answer = await ask(person, "GET mobile/sync/pull", `/api/v1/mtm/mobile/sync/pull?entities=routes%2Ccustomers%2Cvisits%2Ctasks%2Ccontacts&limit=200${since ? `&since=${encodeURIComponent(since)}` : ""}`, { read: true })
    if (good(answer)) since = JSON.parse(answer.text).timestamp ?? since
    return good(answer)
  }
  const notices = async () => good(await ask(person, "GET mobile/notifications", "/api/v1/mtm/mobile/notifications"))
  const push = async (op, data) => {
    count += 1
    const answer = await person.send("/api/v1/mtm/mobile/sync/push", { method: "POST", read: true, body: { operations: [{ operationId: `load-op-${i}-${count}-${Date.now()}`, entity: "visits", op, clientTimestamp: Date.now(), data }] } })
    const result = answer.status === 200 ? JSON.parse(answer.text).results?.[0] : null
    const ok = result?.status === "ok"
    if (!ok) broken.set(`${answer.status} visit ${op}: ${JSON.stringify(result ?? answer.text).slice(0, 160)}`, 1)
    return note(`POST mobile/sync/push (${op})`, answer, ok)
  }
  await timed("start", async () => good(await ask(person, "GET mobile/bootstrap", "/api/v1/mtm/mobile/bootstrap")) && (await pull()) && (await notices()))
  let visit = null
  for (let tick = TRIAL ? 1 : Math.floor(Math.random() * 10); !over; tick += 1) {
    const began = performance.now()
    void timed("place", async () => good(await ask(person, "POST mobile/location", "/api/v1/mtm/mobile/location", { method: "POST", body: { latitude: here.latitude + between(0, 0.0002), longitude: here.longitude + between(0, 0.0002), accuracy: 10, battery: 80, recordedAt: new Date().toISOString(), clientLocationId: `load-${i}-${Date.now()}` } })))
    if (tick % 4 === 3) void timed("notices", notices)
    if (tick % 10 === 5) void timed("pull", pull)
    if (tick % 10 === 2 && !visit) {
      const place = i + AGENTS * (stop++ % 15); here = customerAt(place)
      const id = `load-visit-${i}-${Date.now()}`
      await timed("visit", async () => push("create", { id, customerId: customerId(place), status: "CHECKED_IN", checkInAt: new Date().toISOString(), checkInLat: here.latitude, checkInLng: here.longitude }))
      visit = id
    } else if (tick % 10 === 8 && visit) {
      const id = visit; visit = null
      await timed("visit", async () => push("update", { id, status: "CHECKED_OUT", checkOutAt: new Date().toISOString(), checkOutLat: here.latitude, checkOutLng: here.longitude }))
    }
    await sleep(Math.max(1000, 30_000 - (performance.now() - began)))
  }
}

// ── What the machine is busy with ────────────────────────────────────────────
const ticks = (pid) => { try { const text = readFileSync(`/proc/${pid}/stat`, "utf8"), rest = text.slice(text.lastIndexOf(")") + 2).split(" "); return { name: text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")), cpu: (Number(rest[11]) + Number(rest[12])) / 100, rss: Number(rest[21]) * 4096 } } catch { return null } }
/** A base process that ended takes its time with it, so time is summed from what every process added since the last look. */
let before = new Map(), machine = null
const busy = []
function look() {
  const now = new Map()
  for (const pid of readdirSync("/proc").filter((one) => /^\d+$/.test(one))) { const row = ticks(pid); if (row && (pid === SITE_PID || row.name.startsWith("postgres"))) now.set(pid, row) }
  const idle = os.cpus().reduce((sum, cpu) => sum + cpu.times.idle, 0) / 1000, at = performance.now() / 1000, own = process.cpuUsage(), mine = (own.user + own.system) / 1e6
  if (machine) {
    const took = at - machine.at, grown = (test) => [...now].filter(([pid, row]) => test(pid, row)).reduce((sum, [pid, row]) => sum + Math.max(0, row.cpu - (before.get(pid)?.cpu ?? row.cpu)), 0) / took
    busy.push({ step, counting, site: grown((pid) => pid === SITE_PID), base: grown((pid) => pid !== SITE_PID), crowd: (mine - machine.mine) / took, free: (idle - machine.idle) / took, memory: now.get(SITE_PID)?.rss ?? 0 })
  }
  before = now; machine = { at, idle, mine }
}

const share = (list, p) => { const sorted = [...list].sort((a, b) => a - b); return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null }
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0)

// ── Everybody signs in first, unhurried: the test is of work, not of passwords ──
const most = Math.max(...STEPS), offices = Math.round(most * 0.7), phones = most - offices
const people = []
for (let i = 0; i < offices; i += 1) { const person = new Person(addressOf(i)); await person.signIn(emailOf("office", i), PASSWORD, SLUG); people.push({ kind: "site", run: () => onTheSite(i, person) }) }
const field = []
for (let i = 0; i < phones; i += 1) { const person = new Person(addressOf(OFFICE + i)); await person.signInPhone(emailOf("agent", i), PASSWORD, SLUG); field.push({ kind: "phone", run: () => inTheField(i, person) }) }
console.log(`${offices} people and ${phones} phones (${agentId(0)}…) signed in`)

let inSite = 0, inField = 0, stopped = null
const done = []
const watching = setInterval(look, 5000)
for (const size of STEPS) {
  step = size; counting = false
  const wantSite = Math.round(size * 0.7), coming = [...people.slice(inSite, wantSite), ...field.slice(inField, size - wantSite)]
  inSite = wantSite; inField = size - wantSite
  for (const one of coming) setTimeout(() => one.run().catch((error) => { console.error("a person failed:", error); process.exitCode = 1 }), Math.random() * COMING * 1000)
  const began = performance.now()
  let bad = 0
  while (performance.now() - began < SECONDS * 1000) {
    await sleep(5000)
    counting = performance.now() - began >= COMING * 1000
    while (recent.length && recent[0].at < performance.now() - 30_000) recent.shift()
    const wrong = recent.filter((one) => !one.ok).length / (recent.length || 1), slow = share(recent.map((one) => one.ms), 0.95) ?? 0
    bad = recent.length > 20 && (wrong > 0.05 || slow > 5000) ? bad + 1 : 0
    if (bad >= 6) { stopped = { size, wrong, slow }; break }
  }
  counting = false; done.push(size)
  const requests = samples.filter((one) => one.step === size && one.what === "request")
  console.log(`${size} people: ${requests.length} requests, 95% within ${Math.round(share(requests.map((one) => one.ms), 0.95) ?? 0)} ms, ${requests.filter((one) => !one.ok).length} failed${stopped ? " — stopped" : ""}`)
  if (stopped) break
}
over = true; clearInterval(watching)

// ── The tables ───────────────────────────────────────────────────────────────
const s = (ms) => (ms === null ? "—" : (ms / 1000).toFixed(2).replace(".", ","))
const lines = [`## Нагрузка: ${done.join(" → ")} человек`, "", stopped ? `**Остановлено на ${stopped.size}**: ошибок ${(stopped.wrong * 100).toFixed(1)}%, 95% ответов — до ${s(stopped.slow)} с.` : "Дошло до конца.", "",
  "| Человек | Запросов в секунду | Половина ответов, с | 95% ответов, с | Ошибок | Сайт, ядер | База, ядер | Сама толпа, ядер | Свободно ядер из " + os.cpus().length + " | Память сайта, ГБ |", "|---|---|---|---|---|---|---|---|---|---|"]
const summary = done.map((size) => {
  const requests = samples.filter((one) => one.step === size && one.what === "request"), at = busy.filter((one) => one.step === size && one.counting), ms = requests.map((one) => one.ms)
  const row = { size, rps: requests.length / Math.max(1, SECONDS - COMING), p50: share(ms, 0.5), p95: share(ms, 0.95), failed: requests.filter((one) => !one.ok).length / (requests.length || 1), ...Object.fromEntries(["site", "base", "crowd", "free"].map((key) => [key, mean(at.map((one) => one[key]))])), memory: Math.max(0, ...at.map((one) => one.memory)) }
  lines.push(`| ${size} | ${row.rps.toFixed(1)} | ${s(row.p50)} | ${s(row.p95)} | ${(row.failed * 100).toFixed(2)}% | ${row.site.toFixed(2)} | ${row.base.toFixed(2)} | ${row.crowd.toFixed(2)} | ${row.free.toFixed(2)} | ${(row.memory / 1e9).toFixed(2)} |`)
  return row
})
const table = (title, what, names, label) => { lines.push("", `### ${title}`, "", `| | ${done.join(" | ")} |`, `|---|${done.map(() => "---").join("|")}|`); for (const name of names) lines.push(`| ${label(name)} | ${done.map((size) => { const all = samples.filter((one) => one.step === size && one.what === what && one.name === name), ms = all.map((one) => one.ms); return all.length ? `${s(share(ms, 0.5))} / ${s(share(ms, 0.95))} (${all.length})` : "—" }).join(" | ")} |`) }
table("Когда на экране всё: половина / 95%, с (сколько раз)", "screen", Object.keys(NAMES), (name) => NAMES[name])
const last = done.at(-1), heavy = [...new Set(samples.filter((one) => one.what === "request").map((one) => one.name))].map((name) => ({ name, sum: samples.filter((one) => one.name === name && one.step === last).reduce((sum, one) => sum + one.ms, 0) })).sort((a, b) => b.sum - a.sum).slice(0, 20)
table("Запросы, которых ждали дольше всего", "request", heavy.map((one) => one.name), (name) => `\`${name}\``)
if (broken.size) lines.push("", "### Не получилось", "", ...[...broken].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([key, times]) => `- ${times} × \`${key}\``))
mkdirSync(folder, { recursive: true })
writeFileSync(`${folder}/result.json`, JSON.stringify({ steps: done, stopped, summary, samples, busy }))
writeFileSync(`${folder}/result.md`, lines.join("\n") + "\n")
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n")
console.log(lines.join("\n"))
// A small trial proves the test itself: nothing may fail in it, and every kind of work must have happened.
if (TRIAL) {
  const wanted = ["PATCH /api/v1/tasks/:id", "GET mobile/sync/pull", "POST mobile/location", "POST mobile/sync/push (create)", "POST mobile/sync/push (update)"], missing = wanted.filter((name) => !happened.has(name))
  if (broken.size) { console.error("::error::something failed with a handful of people: the test or the stand is wrong, not the load"); process.exit(1) }
  if (missing.length) { console.error(`::error::never happened: ${missing.join(", ")}`); process.exit(1) }
}
process.exit(process.exitCode ?? 0)
