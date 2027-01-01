/**
 * The company of the «Kadr uçotu» films (Bu gün, Tabel, Əməkdaşlar, Vəzifələr, İzahatlar, Hesabatlar,
 * Parametrlər): thirteen
 * invented people, a month of marks, leave, a business trip, requests and explanations. Everybody and every number
 * is made up (+994 50 000 02 xx: no subscriber's number begins with a zero); nothing leaves this computer.
 *
 * The month of marks is written as rows — nobody can mark yesterday through the app. Everything else goes through
 * the stand's own routes, as an administrator or as the employee in Time, so the screens show what the product made.
 *
 *   DATABASE_URL=postgresql://…@127.0.0.1/film NEXTAUTH_URL=http://localhost:4551 FILM_SEED_PASSWORD=… \
 *     node scripts/help-video/personnel-film-seed.mjs [start | morning | year | books | modules | roles]
 *
 * start: the same company on its first day — nobody in it, nothing set. «Haradan başlamalı» goes through its first steps.
 * morning: everybody is there and nobody has come to work yet today — the films where somebody marks the day on the phone.
 * year: the ordinary day, and what «Analitika» compares: somebody left in the autumn, two of one department are away
 *   together in the coming weeks, and the months of pay before this one are approved. Not in the ordinary company: other films count people.
 *
 * books: the year of a company that keeps its books here too: «Mühasibat» is on, with an organization and an account, the departments have
 *   said what they do, and no month of pay is in the books yet («personnel-wages»).
 *
 * FILM_TZ: the company's clock (default Asia/Baku). «Bu gün» is a picture of the middle of a working day, so a film
 * recorded in the evening takes a zone where it is afternoon. Only a database and a stand on this computer.
 * FILM_LANGUAGE=ru|en — the HR person reads the notices in the language of the film (default az).
 * FILM_DIR: the folder events-surveys-film-net.cjs (loaded into the stand) keeps the messages in — the links to sign and
 * their codes, which would have gone to WhatsApp: the papers already signed in the film were signed with them.
 */
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import bcrypt from "bcryptjs"
import { chromium } from "playwright"
import sharp from "sharp"
import { makeScriptPrisma } from "../_rls.mjs"

const BASE = process.env.NEXTAUTH_URL, PASSWORD = process.env.FILM_SEED_PASSWORD, TZ = process.env.FILM_TZ || "Asia/Baku"
// The language of the film: a notice that comes up over a Russian screen is a Russian one. Everybody else is Azerbaijani.
const LANG = process.env.FILM_LANGUAGE || "az"
if (!["az", "ru", "en"].includes(LANG)) throw new Error("FILM_LANGUAGE: az, ru or en")
for (const url of [process.env.DATABASE_URL, BASE]) if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname)) throw new Error("Only a stand on this computer")
if (!PASSWORD || PASSWORD.length < 10) throw new Error("FILM_SEED_PASSWORD")
const SENT = process.env.FILM_DIR && join(process.env.FILM_DIR, "whatsapp.jsonl")
if (!SENT) throw new Error("FILM_DIR: the folder the stand keeps its messages in (events-surveys-film-net.cjs)")
const ORG = `org-film-personnel-${Date.now().toString(36)}`, SLUG = "demo", LOGIN = "nergiz@numune.example"
const db = await makeScriptPrisma()
const began = Date.now(), step = (what) => console.error(`${Math.round((Date.now() - began) / 1000)}s ${what}`)
const sql = (text, ...values) => db.$transaction(async (tx) => { await tx.$executeRawUnsafe("SELECT set_config('app.rls_bypass','on',true)"); return tx.$executeRawUnsafe(text, ...values) })
const rows = (text, ...values) => db.$transaction(async (tx) => { await tx.$executeRawUnsafe("SELECT set_config('app.rls_bypass','on',true)"); return tx.$queryRawUnsafe(text, ...values) })

// ── The clock ───────────────────────────────────────────────────────────────────────────────────────────────
const parts = (at) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at).map((p) => [p.type, p.value]))
const NOW = new Date(), p0 = parts(NOW), TODAY = `${p0.year}-${p0.month}-${p0.day}`, CLOCK = `${p0.hour}:${p0.minute}`
const add = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
const weekday = (day) => new Date(`${day}T00:00:00Z`).getUTCDay()
// A rehearsal on a Saturday calls it a working day (FILM_DAYS_OFF=0): «Bu gün» of a day off is an empty page.
const OFF = (process.env.FILM_DAYS_OFF ?? "0,6").split(",").map(Number)
if (OFF.includes(weekday(TODAY))) throw new Error(`${TODAY} is a day off: every «today» would be empty. Film on a working day, or rehearse with FILM_DAYS_OFF=0.`)
/** A wall-clock time of the company as an instant. */
const at = (day, clock) => { const guess = new Date(`${day}T${clock}:00Z`), p = parts(guess); return new Date(guess.getTime() - (Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - guess.getTime())) }
const MODE = process.argv[2] ?? "day"
if (!["day", "start", "morning", "year", "books", "modules", "roles"].includes(MODE)) throw new Error("start, morning, year, books, modules, roles, or nothing")
/** The film of the menu: every module a company may be given, without the industry clouds. */
const MODULES = MODE === "modules" ? ["crm", "sales", "contracts", "booking", "omnichannel", "support", "voip", "social", "marketing", "loyalty", "finance", "procurement", "manufacturing", "warehouse", "accounting", "pos", "boards", "mtm", "approvals", "analytics", "ai", "settings"]
  /** The film of the roles: the sections its voice names and the ones beside them. */
  : MODE === "roles" ? ["crm", "sales", "contracts", "omnichannel", "support", "finance", "procurement", "warehouse", "accounting", "pos", "boards", "mtm", "analytics", "settings"] : ["crm", "mtm", ...(MODE === "books" ? ["accounting"] : [])]
if (["day", "year", "books"].includes(MODE) && CLOCK < "09:10") throw new Error(`It is ${CLOCK} in ${TZ}: nobody has come to work yet, so today would be an empty day in every table. Film from 09:10 to midnight there.`)
const minutes = (clock) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)), hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`

// ── People: [name, position, section, hire date, how the month goes] ─────────────────────────────────────
const PEOPLE = [
  ["Kamran Hüseynov", "Marketinq rəhbəri", "Marketinq", "2022-04-11", {}],
  ["Aynur Məmmədova", "Marketinq mütəxəssisi", "Marketinq", "2024-09-04", { late: { 4: 18 } }],
  ["Nigar Səfərova", "Dizayner", "Marketinq", "2025-02-03", { leave: [6, 10] }],
  ["Orxan Quliyev", "Satış rəhbəri", "Satış", "2021-06-15", {}],
  ["Rauf Əliyev", "Satış meneceri", "Satış", "2026-04-10", { late: { 1: 25, 5: 40, 9: 32, 0: 47 } }],
  ["Günel Həsənova", "Satış meneceri", "Satış", "2025-08-18", { late: { 7: 12 }, today: "leave" }],
  ["Tural İsmayılov", "Satış meneceri", "Satış", "2026-01-12", { absent: [3], today: "absent" }],
  ["Sevda Cəfərova", "Baş mühasib", "Mühasibatlıq", "2020-03-02", { remote: 4 }],
  ["Elçin Babayev", "Mühasib", "Mühasibatlıq", "2023-11-20", { sick: [8, 6], late: { 0: 14 } }],
  ["Vüsal Kərimov", "Anbar müdiri", "Anbar", "2021-09-01", { over: [2, 3, 7] }],
  ["Zaur Nəbiyev", "Anbardar", "Anbar", "2024-05-13", { unfinished: 1, over: [3, 7] }],
  ["Fərid Abbasov", "Anbardar", "Anbar", "2026-02-02", { absent: [5], today: "absent" }],
  ["Lalə Rzayeva", "Kadrlar üzrə mütəxəssis", "Kadrlar", "2023-01-16", { trip: [2, 1] }],
]

/** Which department a section belongs to: the board groups by department, the reports by section. */
const DEPARTMENT = { "Marketinq": "Kommersiya", "Satış": "Kommersiya", "Mühasibatlıq": "Maliyyə və kadrlar", "Kadrlar": "Maliyyə və kadrlar", "Anbar": "Logistika" }

// ── The stand's routes ──────────────────────────────────────────────────────────────────────────────────────
const jar = new Map()
async function call(path, { method = "GET", body, token, form, ok = [200, 201] } = {}) {
  const res = await fetch(BASE + path, { method, redirect: "manual", headers: { origin: BASE, ...(token ? { authorization: `Bearer ${token}`, "x-field-device-id": "film-phone" } : { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }),
    ...(form ? { "content-type": "application/x-www-form-urlencoded" } : body ? { "content-type": "application/json" } : {}) }, body: form ? new URLSearchParams(form) : body ? JSON.stringify(body) : undefined })
  if (!token) for (const c of res.headers.getSetCookie()) { const [kv] = c.split(";"), i = kv.indexOf("="); jar.set(kv.slice(0, i), kv.slice(i + 1)) }
  const text = await res.text(); let data; try { data = JSON.parse(text) } catch { data = text.slice(0, 300) }
  if (!form && !ok.includes(res.status)) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(data).slice(0, 400)}`)
  return data
}
const hr = async (path, options) => { const r = await call(`/api/v1/mtm/attendance${path}`, options); return r?.data ?? r }

// ── The company ─────────────────────────────────────────────────────────────────────────────────────────────
// An earlier run's company steps aside: its history tables refuse to be deleted.
await sql(`UPDATE organizations SET slug = 'old-' || id, "isActive" = false WHERE slug = $1`, SLUG)
const hash = await bcrypt.hash(PASSWORD, 10)
await sql(`INSERT INTO organizations (id, name, slug, plan, features, modules, settings, "maxUsers", "maxContacts", "updatedAt") VALUES ($1, 'Nümunə MMC', $2, 'enterprise', $4::jsonb, $5::jsonb, $3::jsonb, 100, 1000, now())`, ORG, SLUG,
  JSON.stringify({ language: "az", timezone: TZ, invoice: MODE === "start" ? { defaultCurrency: "AZN" } : { companyName: "Nümunə MMC", defaultCurrency: "AZN", signerName: "Nərgiz Məmmədova", signerTitle: "Direktor" } }),
  JSON.stringify(MODULES), JSON.stringify({ ...Object.fromEntries(MODULES.map((one) => [one, true])), "route-field": true }))
const admin = `film-u-${randomUUID().slice(0, 8)}`
await sql(`INSERT INTO users (id, "organizationId", name, email, role, "passwordHash", "preferredLanguage", "isActive", "updatedAt") VALUES ($1, $2, 'Nərgiz Məmmədova', $3, 'admin', $4, $5, true, now())`, admin, ORG, LOGIN, hash, LANG)
// The HR specialist whom «Tabeli kim görür» opens the whole company's timesheet to: a CRM login, not a tracked employee.
await sql(`INSERT INTO users (id, "organizationId", name, email, role, "passwordHash", "preferredLanguage", "isActive", "updatedAt") VALUES ($1, $2, 'Aydan Nağıyeva', 'aydan@numune.example', 'manager', $3, 'az', true, now())`, `film-u-${randomUUID().slice(0, 8)}`, ORG, hash)
// The people of «Rollar»: who works under which role; Zaur is given the cashier's in the frame.
if (MODE === "roles") for (const [name, login, role] of [["Rauf Əliyev", "rauf", "sales"], ["Günel Həsənova", "gunel", "sales"], ["Sevda Cəfərova", "sevda", "accountant"], ["Vüsal Kərimov", "vusal", "storekeeper"], ["Zaur Nəbiyev", "zaur", "viewer"]])
  await sql(`INSERT INTO users (id, "organizationId", name, email, role, "passwordHash", "preferredLanguage", "isActive", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, 'az', true, now())`, `film-u-${randomUUID().slice(0, 8)}`, ORG, name, `${login}@numune.example`, role, hash)
for (const [key, value] of [["attendanceEnabled", true], ["timezone", TZ]]) await sql(`INSERT INTO mtm_settings (id, "organizationId", key, value, "updatedAt") VALUES ($1, $2, $3, $4::jsonb, now())`, randomUUID(), ORG, key, JSON.stringify(value))
const FIRST_DAY = MODE === "start" || MODE === "modules" || MODE === "roles"
if (!FIRST_DAY) await sql(`INSERT INTO mtm_attendance_rules (id, "organizationId", "effectiveFrom", timezone, "startTime", "endTime", "lunchMinutes", "lunchStart", "lateGraceMinutes", "weekendDays", "createdBy") VALUES ($1, $2, '2026-01-01', $3, '09:00', '18:00', 60, '13:00', 10, $5::int[], $4)`, randomUUID(), ORG, TZ, admin, OFF)

// The number the links to sign and their codes go from (whatsapp-login-code.ts): the stand keeps them, nothing is sent.
const SENDER = process.env.MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID, NUMBER = process.env.MTM_LOGIN_CODE_SENDER_PHONE_NUMBER_ID
if (!SENDER || !NUMBER) throw new Error("MTM_LOGIN_CODE_SENDER_ORGANIZATION_ID and …_PHONE_NUMBER_ID: whose number signs")
await sql(`INSERT INTO organizations (id, name, slug, "updatedAt") VALUES ($1, 'Nümunə WhatsApp', 'film-whatsapp', now()) ON CONFLICT DO NOTHING`, SENDER)
await sql(`INSERT INTO channel_configs (id, "organizationId", "channelType", "configName", "isActive", "phoneNumberId", "apiKey", "updatedAt") VALUES ('film-whatsapp', $1, 'whatsapp', 'WhatsApp', true, $2, 'film', now()) ON CONFLICT DO NOTHING`, SENDER, NUMBER)

const csrf = await call("/api/auth/csrf")
await call("/api/auth/callback/credentials", { method: "POST", form: { csrfToken: csrf.csrfToken, email: LOGIN, password: PASSWORD, organizationSlug: SLUG, redirect: "false", json: "true" } })
const session = await call("/api/auth/session"); if (session?.user?.organizationId !== ORG) throw new Error("The stand did not sign in: " + JSON.stringify(session).slice(0, 200))

// Every lesson of the section was seen: the window «first time here» would cover its own page.
const lessons = [...readFileSync(new URL("../../src/content/help/video-assets.ts", import.meta.url), "utf8").matchAll(/slug: "(personnel-[a-z]+)"/g)].map((m) => m[1])
await call("/api/v1/users/me/preferences", { method: "PUT", body: { helpVideoSeen: [...new Set(lessons)] } }).catch((e) => console.error("lessons:", e.message))
step("signed in")
if (FIRST_DAY) { console.log(JSON.stringify({ organization: ORG, slug: SLUG, login: LOGIN, tz: TZ, today: TODAY, clock: CLOCK, people: 0 })); await db.$disconnect(); process.exit(0) }
const id = {}, departments = {}, sections = {}
for (const [i, [name, position, section, hireDate]] of PEOPLE.entries()) {
  const made = await hr("/employees/new", { method: "POST", body: { name, phone: `+994500000${200 + i}`, position, hireDate, ...(departments[DEPARTMENT[section]] ? { departmentId: departments[DEPARTMENT[section]] } : { newDepartmentName: DEPARTMENT[section] }), ...(sections[section] ? { teamId: sections[section] } : { newTeamName: section }) } })
  id[name] = made.agentId
  const [placed] = await rows(`SELECT "departmentId" AS d, "teamId" AS t FROM mtm_agents WHERE id = $1`, made.agentId)
  departments[DEPARTMENT[section]] ??= placed.d; sections[section] ??= placed.t
}
// Everyone has been in Time since they were hired; two have not opened it yet.
await sql(`UPDATE mtm_agents SET "attendanceIncludedFrom" = '2026-01-01', "createdAt" = '2026-01-01' WHERE "organizationId" = $1 AND "attendanceIncludedFrom" IS NOT NULL`, ORG)
await sql(`UPDATE mtm_agents SET "passwordHash" = $2 WHERE "organizationId" = $1 AND name <> ALL($3)`, ORG, hash, ["Tural İsmayılov", "Fərid Abbasov"])
for (const [boss, team] of [["Kamran Hüseynov", ["Aynur Məmmədova", "Nigar Səfərova"]], ["Orxan Quliyev", ["Rauf Əliyev", "Günel Həsənova", "Tural İsmayılov"]]]) {
  await sql(`UPDATE mtm_agents SET role = 'MANAGER' WHERE id = $1`, id[boss])
  for (const name of team) await sql(`UPDATE mtm_agents SET "managerId" = $2 WHERE id = $1`, id[name], id[boss])
}
// Kamran decides his people's requests in «Kabinetim» too: as much as his own sign-in may in the CRM.
const lead = `film-u-${randomUUID().slice(0, 8)}`
await sql(`INSERT INTO users (id, "organizationId", name, email, role, "passwordHash", "preferredLanguage", "isActive", "updatedAt") VALUES ($1, $2, 'Kamran Hüseynov', 'kamran@numune.example', 'manager', $3, 'az', true, now())`, lead, ORG, hash)
await sql(`UPDATE mtm_agents SET "userId" = $2 WHERE id = $1`, id["Kamran Hüseynov"], lead)
// What colleagues see of each other: a desk number, never the one people sign in with.
for (const [i, [name]] of PEOPLE.entries()) if (i % 4 !== 3) await sql(`UPDATE mtm_agents SET "workPhone" = $2 WHERE id = $1`, id[name], `012 000 02 ${10 + i}`)

await call("/api/v1/mtm/attendance/calendar/official", { method: "POST", body: { year: Number(TODAY.slice(0, 4)) } }).catch((e) => console.error("holidays:", e.message))
step("people")
// ── The month of marks ──────────────────────────────────────────────────────────────────────────────────────
const holidays = new Set()
const first = add(`${TODAY.slice(0, 7)}-01`, 0), from = add(first, -31).slice(0, 7) + "-01"
const workdays = []; for (let d = from; d < TODAY; d = add(d, 1)) if (!OFF.includes(weekday(d)) && !holidays.has(d)) workdays.push(d)
/** The nth working day before today: 1 is the last one. */
const back = (n) => workdays[workdays.length - n]
const seeded = (text) => { let h = 7; for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h }
const marks = { days: [], events: [] }
// Nobody but the ones with `over` works past the norm: a minute more would already be overtime in the reports.
async function mark(name, day, { start, end = null, lunch = true, state }) {
  const workday = randomUUID(), events = [["START", start]]
  if (lunch) { const out = 13 * 60 + (seeded(name + day) % 6); events.push(["PAUSE", hhmm(out)]); events.push(["RESUME", hhmm(out + 60)]) }
  if (end) events.push(["FINISH", end])
  const live = day === TODAY ? events.filter(([, clock]) => clock <= CLOCK) : events
  const paused = live.at(-1)[0] === "PAUSE", pause = live.find((e) => e[0] === "PAUSE"), resume = live.find((e) => e[0] === "RESUME"), done = live.find((e) => e[0] === "FINISH")
  marks.days.push({ id: workday, agent: id[name], day, status: state ?? (done ? "COMPLETED" : paused ? "PAUSED" : "STARTED"), start: at(day, start), paused: paused ? at(day, pause[1]) : null, done: done ? at(day, done[1]) : null, pause: pause && resume ? (minutes(resume[1]) - minutes(pause[1])) * 60 : 0 })
  for (const [type, clock] of live) marks.events.push({ id: randomUUID(), agent: id[name], workday, type, at: at(day, clock) })
}
const away = {} // name → set of days with a recorded reason
for (const [name, , , hired, how] of PEOPLE) {
  away[name] = new Set()
  const span = (start, length) => { for (let i = 0; i < length; i++) away[name].add(back(start - i)) }
  if (how.leave) span(how.leave[0], 5); if (how.sick) span(how.sick[0], 3); if (how.trip) span(how.trip[0], 2); if (how.remote) span(how.remote, 1)
  for (const [i, day] of workdays.entries()) {
    const n = workdays.length - i
    if (day < hired || away[name].has(day) || how.absent?.includes(n)) continue
    const s = seeded(`${name}|${day}`), late = how.late?.[n], start = hhmm(9 * 60 + (late ?? s % 9)), over = how.over?.includes(n)
    await mark(name, day, { start, end: how.unfinished === n ? null : hhmm(18 * 60 + (over ? 95 + (s % 30) : late ? 0 : Math.floor(s / 97) % ((s % 9) + 1))) })
  }
  if (MODE === "morning" || how.today || TODAY < hired || OFF.includes(weekday(TODAY))) continue
  await mark(name, TODAY, { start: how.late?.[0] ? hhmm(9 * 60 + how.late[0]) : hhmm(9 * 60 + (seeded(name) % 9)), end: hhmm(18 * 60) })
}

// timestamps are kept without a zone, in UTC
const UTC = (column) => `(${column} AT TIME ZONE 'UTC')`
await sql(`INSERT INTO mtm_agent_workdays (id, "organizationId", "agentId", "workDate", status, "startedAt", "pausedAt", "completedAt", "totalPausedSeconds", "updatedAt")
  SELECT id, $1, agent, day, status::"MtmWorkdayStatus", ${UTC("start")}, ${UTC("paused")}, ${UTC("done")}, pause, now() FROM jsonb_to_recordset($2::jsonb) AS r(id text, agent text, day date, status text, start timestamptz, paused timestamptz, done timestamptz, pause int)`, ORG, JSON.stringify(marks.days))
await sql(`INSERT INTO mtm_agent_workday_events (id, "organizationId", "agentId", "workdayId", type, "occurredAt", "claimedAt", "appliedAt", "serverReceivedAt")
  SELECT id, $1, agent, workday, type::"MtmWorkdayEventType", ${UTC("at")}, ${UTC("at")}, ${UTC("at")}, ${UTC("at")} FROM jsonb_to_recordset($2::jsonb) AS r(id text, agent text, workday text, type text, at timestamptz)`, ORG, JSON.stringify(marks.events))

step("marks")
// ── What HR recorded, what people asked and explained ───────────────────────────────────────────────────────
const directory = await hr("/recordings"), kind = (key) => directory.catalogue.items.find((k) => k.key === key)?.key
const record = (names, key, start, end, reason) => hr("/recordings", { method: "POST", body: { clientRequestId: randomUUID(), agentIds: names.map((n) => id[n]), dayKindKey: kind(key), catalogueVersion: directory.catalogue.version, unit: "DAYS", startDate: start, endDate: end, reason } })
await record(["Nigar Səfərova"], "ANNUAL_LEAVE", back(6), back(2), "Əmək məzuniyyəti")
await record(["Elçin Babayev"], "SICK_LEAVE", back(8), back(6), "Xəstəlik vərəqəsi")
await record(["Lalə Rzayeva"], "BUSINESS_TRIP", back(2), back(1), "Gəncə filialına ezamiyyət")
// A remote day without marks: together with the trip it fills both «norma üzrə» columns of «Kim az, kim çox işləyib».
await record(["Sevda Cəfərova"], "REMOTE_WORK", back(4), back(4), "Uzaqdan iş: illik hesabat")
await record(["Günel Həsənova"], "ANNUAL_LEAVE", TODAY, add(TODAY, 3), "Əmək məzuniyyəti")

const time = async (name) => (await call("/api/v1/mtm/mobile/auth", { method: "POST", token: "none", body: { application: "TIME", phone: `+994500000${200 + PEOPLE.findIndex((x) => x[0] === name)}`, password: PASSWORD, organizationSlug: SLUG } })).data.token
const mine = (token, path, body) => call(`/api/v2/mtm/mobile/route-field/attendance${path}`, { method: "POST", token, body })
const next = (n) => { let d = TODAY; while (n) { d = add(d, 1); if (!OFF.includes(weekday(d))) n-- } return d }
const aynur = await time("Aynur Məmmədova"), rauf = await time("Rauf Əliyev"), zaur = await time("Zaur Nəbiyev"), elchin = await time("Elçin Babayev")
await mine(aynur, "/requests", { clientRequestId: randomUUID(), kind: "ANNUAL_LEAVE", unit: "DAYS", startDate: next(14), endDate: add(next(14), 6), reason: "Əmək məzuniyyəti", attachmentIds: [] })
await mine(zaur, "/requests", { clientRequestId: randomUUID(), kind: "TIME_CORRECTION", unit: "HOURS", startDate: back(1), endDate: back(1), startTime: "08:55", endTime: "18:10", reason: "Çıxışı qeyd etməyi unutdum", attachmentIds: [] })
await mine(elchin, "/requests", { clientRequestId: randomUUID(), kind: "HOURLY_ABSENCE", unit: "HOURS", startDate: next(1), endDate: next(1), startTime: "15:00", endTime: "17:00", reason: "Həkim qəbulu", attachmentIds: [] })

step("requests")
// Explanations: decided ones earlier in the month, one answered and waiting, one asked and silent.
const ask = (items) => hr("/explanations", { method: "POST", body: { items: items.map(([name, date, k]) => ({ agentId: id[name], date, kind: k })) } })
await ask([["Rauf Əliyev", back(9), "LATE"], ["Rauf Əliyev", back(5), "LATE"], ["Rauf Əliyev", back(1), "LATE"], ["Aynur Məmmədova", back(4), "LATE"], ["Tural İsmayılov", back(3), "ABSENT"]])
await mine(rauf, "/explanations", { date: back(9), kind: "LATE", text: "Metroda qatar gecikdi, 20 dəqiqə tuneldə dayandıq." })
await mine(rauf, "/explanations", { date: back(5), kind: "LATE", text: "Yuxuya qalmışam." })
await mine(rauf, "/explanations", { date: back(1), kind: "LATE", text: "Səhər müştəri ilə görüşdüm, sonra ofisə gəldim." })
await mine(aynur, "/explanations", { date: back(4), kind: "LATE", text: "Uşağı bağçaya aparmışdım, yol bağlı idi." })
const listed = (await hr(`/explanations?from=${from}&to=${TODAY}`)).items, of = (name, date) => listed.find((x) => x.employeeId === id[name] && x.date === date).id
await hr(`/explanations/${of("Rauf Əliyev", back(9))}/decision`, { method: "POST", body: { decision: "ACCEPTED" } })
await hr(`/explanations/${of("Rauf Əliyev", back(5))}/decision`, { method: "POST", body: { decision: "REJECTED" } })
await hr(`/explanations/${of("Aynur Məmmədova", back(4))}/decision`, { method: "POST", body: { decision: "ACCEPTED" } })

step("explanations")
// Almost everyone has opened Time; three phones wait for HR's yes, two have it.
for (const name of ["Kamran Hüseynov", "Nigar Səfərova", "Orxan Quliyev", "Günel Həsənova", "Sevda Cəfərova", "Vüsal Kərimov"]) await time(name)
// They did it over the last weeks, not all this morning.
for (const [i, name] of Object.keys(id).entries()) await sql(`UPDATE mtm_audit_logs SET "createdAt" = "createdAt" - make_interval(days => $3::int) WHERE "organizationId" = $1 AND "agentId" = $2 AND action = 'MOBILE_LOGIN'`, ORG, id[name], 12 + (i * 5) % 17)

// ── Branches ────────────────────────────────────────────────────────────────────────────────────────────────
const branch = (name, address, latitude, longitude) => hr("/branches", { method: "POST", body: { requestId: randomUUID(), expectedRevisionId: null, branchId: null, name, address, latitude, longitude, radiusMeters: 150, active: true } }).then((r) => r.branch.id)
const office = await branch("Baş ofis", "Bakı şəh., Nümunə küç. 12", 40.4093, 49.8671), store = await branch("Anbar", "Bakı şəh., Nümunə şossesi 5", 40.4401, 49.9312)
for (const [name, , department] of PEOPLE) await hr("/branches/assignments", { method: "POST", body: { requestId: randomUUID(), expectedRevisionId: null, agentId: id[name], branchId: department === "Anbar" ? store : office } })
// ── Positions and pay ────────────────────────────────────────────────────────────────────────────────────────────
// The list from the cards, a second place for the head of sales, everybody's salary since last month, and two job
// descriptions. Günel's contract has a number: her order is written in the film.
step("branches")
const PAY = { "Satış meneceri": 900, "Satış rəhbəri": 1400, "Anbardar": 650, "Anbar müdiri": 1100, "Baş mühasib": 1500, "Mühasib": 1000, "Dizayner": 950, "Marketinq rəhbəri": 1600, "Marketinq mütəxəssisi": 1000, "Kadrlar üzrə mütəxəssis": 1000 }
await hr("/positions/from-cards", { method: "POST", body: {} })
for (const row of (await hr("/positions")).positions) {
  await hr(`/positions/${row.id}`, { method: "PATCH", body: { name: row.name, departmentId: row.departmentId, teamId: row.teamId, headcount: row.name === "Satış rəhbəri" ? 2 : row.headcount, pay: String(PAY[row.name]) } })
  if (row.name.startsWith("Satış")) await hr(`/positions/${row.id}/instruction`, { method: "PUT", body: { duties: "Müştərilərlə danışıqlar aparır\nTəklif hazırlayır və göndərir\nSatış planını yerinə yetirir", rights: "5 %-ə qədər güzəşt etmək", responsibility: "Müştəri məlumatlarının məxfiliyinə görə", requirements: "Ali təhsil\nSatışda ən azı 1 il təcrübə" } })
}
await hr("/positions/pay", { method: "POST", body: { from, people: PEOPLE.map(([name, position]) => ({ agentId: id[name], pay: String(PAY[position]) })) } })
// Where the money goes: all but the two of the stock are paid by the bank. The accounts are invented, their check digits hold.
const iban = (n) => { const own = `FILM${String(n).padStart(20, "0")}`, digits = [...`${own}AZ00`].map((c) => parseInt(c, 36)).join(""); return `AZ${String(98n - (BigInt(digits) % 97n)).padStart(2, "0")}${own}` }
for (const [i, [name]] of PEOPLE.entries()) if (!["Zaur Nəbiyev", "Fərid Abbasov"].includes(name)) await hr(`/payroll/people/${id[name]}`, { method: "PUT", body: { standing: { account: iban(1000 + i), bank: "Nümunə Bank", held: [] } } })
// ── Personal files ───────────────────────────────────────────────────────────────────────────────────────────
// Günel's contract has a number (her order is in the film of positions). Fərid's file is written but for the address:
// his labour contract is made in the film. Two days come near: Tural's contract and Zaur's identity card end.
const PERSON = { legalName: null, birthDate: null, gender: null, citizenship: null, docKind: null, fin: null, docNumber: null, docIssuedOn: null, docIssuedBy: null, docExpiresOn: null, registeredAddress: null, livingAddress: null, emergencyName: null, emergencyRelation: null, emergencyPhone: null }
const CONTRACT = { number: null, signedOn: null, term: null, endsOn: null, probationMonths: null, regime: null, workplace: null, ssn: null }
const file = (name, person, contract, { maritalStatus = null, education = [] } = {}) => hr(`/employees/${id[name]}/dossier`, { method: "PUT", body: { expectedVersion: 0, person: { ...PERSON, ...person }, family: { maritalStatus, members: [] }, education, military: { status: null, ticketNumber: null, rank: null }, contract: { ...CONTRACT, ...contract } } })
// Aynur's has everything but the FİN and the contract's number — the two questions of the lesson about the card; her birthday comes in three days.
await file("Aynur Məmmədova", { legalName: "Məmmədova Aynur Kamal qızı", birthDate: `1994${add(TODAY, 3).slice(4)}`, gender: "female", citizenship: "Azərbaycan", docKind: "id_card", docNumber: "AA 0000002", docIssuedOn: "2021-03-15", docIssuedBy: "Nümunə rayon şöbəsi", registeredAddress: "Bakı şəh., Nümunə küç. 7, m. 21", livingAddress: "Bakı şəh., Nümunə küç. 7, m. 21" }, { signedOn: "2024-09-04", term: "indefinite" }, { maritalStatus: "married", education: [{ level: "bachelor", institution: "Nümunə Universiteti", speciality: "Marketinq", graduatedYear: 2016 }] })
await file("Günel Həsənova", { legalName: "Həsənova Günel Elman qızı" }, { number: "ƏM-2025/018", signedOn: "2025-08-18" })
await file("Fərid Abbasov", { legalName: "Abbasov Fərid Nizami oğlu", birthDate: "1998-05-14", gender: "male", citizenship: "Azərbaycan", docKind: "id_card", fin: "7DEMO31", docNumber: "AA 0000031", docIssuedOn: "2023-06-01", docIssuedBy: "Nümunə rayon şöbəsi" }, {})
await file("Tural İsmayılov", { legalName: "İsmayılov Tural Rəşad oğlu" }, { number: "ƏM-2026/002", signedOn: "2026-01-12", term: "fixed", endsOn: add(TODAY, 18) })
await file("Zaur Nəbiyev", { legalName: "Nəbiyev Zaur Akif oğlu", docKind: "id_card", docExpiresOn: add(TODAY, 25) }, {})
await file("Elçin Babayev", { legalName: "Babayev Elçin Sabir oğlu" }, { number: "ƏM-2023/041", signedOn: "2023-11-20", term: "indefinite" })
// Elçin leaves in a film and is paid for the leave he has not used: some days have to be left on his last day.
await hr("/leave/entitlements", { method: "POST", body: { requestId: randomUUID(), agentId: id["Elçin Babayev"], expectedVersion: 0, baseDays: null, extraDays: 0, opening: { usedDays: 0, carryDays: 9 }, reason: "Kağız jurnaldan köçürülüb" } })
// Aynur's balance is known: her own page counts what a new application would leave her.
await hr("/leave/entitlements", { method: "POST", body: { requestId: randomUUID(), agentId: id["Aynur Məmmədova"], expectedVersion: 0, baseDays: null, extraDays: 0, opening: { usedDays: 0, carryDays: 4 }, reason: "Kağız jurnaldan köçürülüb" } })

step("files")
// ── The company's own requisites, signature and stamp ─────────────────────────────────────────────────────────
const picture = async (svg) => `data:image/png;base64,${(await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64")}`
const signature = await picture(`<svg xmlns="http://www.w3.org/2000/svg" width="420" height="160"><path d="M20 112c34-70 58-92 66-78 9 16-30 88-20 92 12 4 34-66 50-64 13 2-12 50 2 52 16 3 26-46 42-44 12 2-6 38 6 40 14 2 24-34 38-32 11 2-4 28 8 30 22 4 52-40 96-42 30-1 52 10 92 4" fill="none" stroke="#1d3a8a" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`)
const stamp = await picture(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" font-family="DejaVu Sans, Arial, sans-serif" fill="#1f4fa3" text-anchor="middle"><g fill="none" stroke="#1f4fa3"><circle cx="160" cy="160" r="150" stroke-width="7"/><circle cx="160" cy="160" r="104" stroke-width="3"/></g><path id="r" d="M160 160m-120 0a120 120 0 1 1 240 0a120 120 0 1 1-240 0" fill="none"/><text font-size="25" letter-spacing="5"><textPath href="#r" startOffset="25%">LEADDRIVE DEMO</textPath></text><text x="160" y="152" font-size="30" font-weight="bold">NÜMUNƏ</text><text x="160" y="188" font-size="22">Bakı</text></svg>`)
await call("/api/v1/settings/invoice", { method: "PUT", body: { companyName: "Nümunə MMC", companyVoen: "9900000001", companyAddress: "Bakı şəh., Nümunə küç. 12", signerName: "Nərgiz Məmmədova", signerTitle: "Direktor", signerSignatureUrl: signature, companyStampUrl: stamp } })

// ── What the company has given out ─────────────────────────────────────────────────────────────────────────
for (const [name, ...items] of [
  ["Elçin Babayev", ["Noutbuk", "NB-014", "çanta və adapterlə", "2023-11-20"], ["Giriş kartı", "1042", "", "2023-11-20"]],
  ["Aynur Məmmədova", ["Noutbuk", "NB-021", "", "2024-09-04"], ["Telefon", "TL-07", "", "2025-03-03"]],
  ["Orxan Quliyev", ["Avtomobil", "99-DD-001", "", "2022-04-18"], ["Noutbuk", "NB-009", "", "2021-06-15"]],
  ["Vüsal Kərimov", ["Anbarın açarları", "", "2 dəst", "2021-09-01"]],
  ["Sevda Cəfərova", ["Monitor", "MN-03", "", "2024-01-15"]],
  ["Nigar Səfərova", ["Noutbuk", "NB-024", "", "2025-02-03"], ["Monitor", "MN-05", "", "2025-02-03"]],
]) await hr(`/employees/${id[name]}/property`, { method: "POST", body: { items: items.map(([thing, number, note, issuedOn]) => ({ name: thing, number, note, issuedOn })) } })

step("things")
// ── Papers already on their way ────────────────────────────────────────────────────────────────────────────
// Everybody signs by the link and with the code that came to them: the stand kept both instead of sending them.
const phoneOf = (name) => `994500000${200 + PEOPLE.findIndex((one) => one[0] === name)}`
const messages = (name) => readFileSync(SENT, "utf8").trim().split("\n").map((line) => JSON.parse(line)).filter((one) => String(one.to).replace(/\D/g, "") === phoneOf(name) && one.template)
const last = (name, found) => messages(name).map((one) => JSON.stringify(one.template)).map(found).filter(Boolean).at(-1)
const linkOf = (name) => { const token = last(name, (text) => (text.includes("contract_sign_request") ? text.match(/"text":"([\w.~-]{40,})"/)?.[1] : null)); if (!token) throw new Error(`no link to sign for ${name}`); return token }
async function sign(name) {
  const token = linkOf(name)
  await call(`/api/v1/sign/${token}/code`, { method: "POST", token: "none", body: {} })
  const code = last(name, (text) => text.match(/"text":"(\d{6})"/)?.[1])
  await call(`/api/v1/sign/${token}`, { method: "POST", token: "none", body: { method: "typed", payload: { typedName: name, font: "dancing-script" }, code } })
}
const send = (name, body) => hr(`/employees/${id[name]}/documents`, { method: "POST", body: { companySignerId: null, ...body } })
// The rules every employee has read: a template of the company, six copies, four signed.
const browser = await chromium.launch({ executablePath: process.env.GUIDE_CHROMIUM_PATH || undefined }), paper = await browser.newPage()
async function template(title, file, lines) {
  await paper.setContent(`<body style="font:15px/1.6 Georgia,serif;margin:60px"><h1 style="font-size:24px">${title}</h1>${lines.map((line, i) => `<p>${i + 1}. ${line}</p>`).join("")}</body>`)
  const form = new FormData(); form.set("file", new Blob([await paper.pdf({ format: "A4" })], { type: "application/pdf" }), file); form.set("title", title)
  const kept = await fetch(`${BASE}/api/v1/mtm/attendance/document-templates`, { method: "POST", headers: { origin: BASE, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }, body: form })
  if (!kept.ok) throw new Error(`template: ${kept.status} ${(await kept.text()).slice(0, 300)}`)
  return (await hr("/document-templates")).templates.find((one) => one.title === title).id
}
const fire = await template("Yanğın təhlükəsizliyi qaydaları", "yangin-tehlukesizliyi.pdf", ["Çıxış yollarını və yanğınsöndürənlərin qarşısını boş saxlayın.", "İşdən çıxanda elektrik cihazlarını söndürün.", "Yanğın olanda 101-ə zəng edin və binanı pilləkənlə tərk edin.", "Təhlükəni görən dərhal rəhbərinə xəbər verir."])
const house = await template("Daxili intizam qaydaları", "daxili-qaydalar.pdf", ["İş günü saat 09:00-da başlayır, 18:00-da bitir, nahar fasiləsi bir saatdır.", "Gecikən və ya gələ bilməyən əməkdaş rəhbərinə əvvəlcədən xəbər verir.", "Məzuniyyət ərizəsi ən azı iki həftə əvvəl göndərilir.", "Verilən avadanlıq qorunur və işdən çıxanda qaytarılır."])
// ── Whom the company looks for ───────────────────────────────────────────────────────────────────────────────
// A storeman, for nine days: somebody at every step of the board. Nobody's number answers, and the days are written after —
// the page opens a vacancy only today.
const hiring = (path, body) => hr(`/hiring${path}`, { method: "POST", body }), wanted = (await hr("/hiring/choices")).positions.find((one) => one.name === "Anbardar")
const search = (await hiring("", { title: "Anbardar", positionId: wanted?.id ?? null, headcount: 1, pay: { from: "600", to: "700" }, wants: ["ready:experience", "ready:fulltime"], about: "", place: "Bakı", leadUserId: null })).id
const candidate = async (name, digits, source, days, note = "") => { const { id: made } = await hiring(`/vacancies/${search}/candidates`, { name, phone: `+9945000002${digits}`, source, note }); await sql(`UPDATE mtm_candidates SET "createdAt" = $2 WHERE id = $1`, made, at(back(days), "10:20")); await sql(`UPDATE mtm_candidate_events SET at = $2 WHERE "candidateId" = $1`, made, at(back(days), "10:20")); return made }
const goes = (who, body) => hiring(`/candidates/${who}`, body), soon = CLOCK < "15:20" ? `${TODAY}T16:00` : `${next(1)}T11:00`
await candidate("Samir Nağıyev", 61, "wa", 1); await candidate("Nurlan Həsənli", 62, "insta", 1)
const again = await candidate("Murad Əhmədov", 63, "site", 3); await goes(again, { action: "missed" }); await sql(`UPDATE mtm_candidates SET "nextAt" = $2 WHERE id = $1`, again, at(TODAY, "09:00"))
await goes(await candidate("Aysu Kazımova", 64, "insta", 4), { action: "meet", at: soon })
const met = await candidate("Emil Qasımov", 65, "site", 6); await goes(met, { action: "meet", at: soon }); await sql(`UPDATE mtm_candidates SET "meetAt" = $2 WHERE id = $1`, met, CLOCK < "11:40" ? at(back(1), "11:00") : at(TODAY, "11:00"))
await goes(await candidate("Kənan Vəliyev", 66, "team", 7), { action: "offer" }); await goes(await candidate("Pərviz Sultanov", 67, "insta", 8), { action: "reject", reason: "pay" })
await sql(`UPDATE mtm_vacancies SET "createdAt" = $2 WHERE id = $1`, search, at(back(9), "10:00"))
await paper.setContent(`<body style="font:15px/1.6 Georgia,serif;margin:60px"><h1 style="font-size:26px;margin:0">Emil Qasımov</h1><p style="margin:4px 0 26px">Anbardar · Bakı · +994 50 000 02 65</p><h2 style="font-size:18px">Təcrübə</h2><p><b>2022–2026</b> · Nümunə Logistika, anbardar<br>Malın qəbulu, sayım, yükləmə. Forklift sürmək hüququ var.</p><p><b>2019–2022</b> · Nümunə Market, satıcı</p><h2 style="font-size:18px">Təhsil</h2><p>Bakı Nümunə Kolleci, 2019</p></body>`)
const resume = new FormData(); resume.set("input", "{}"); resume.set("file", new Blob([await paper.pdf({ format: "A4" })], { type: "application/pdf" }), "emil-qasimov-cv.pdf")
const kept = await fetch(`${BASE}/api/v1/mtm/attendance/hiring/candidates/${met}/file`, { method: "POST", headers: { origin: BASE, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }, body: resume })
if (!kept.ok) throw new Error(`resume: ${kept.status} ${(await kept.text()).slice(0, 300)}`)
step("candidates")
await browser.close()
const READ = ["Aynur Məmmədova", "Orxan Quliyev", "Sevda Cəfərova", "Vüsal Kərimov", "Zaur Nəbiyev", "Rauf Əliyev"]
await hr("/documents/batch", { method: "POST", body: { savedTemplateId: fire, agentIds: READ.map((name) => id[name]) } })
for (const name of READ.slice(0, 4)) await sign(name)
// The house rules wait for Aynur: she signs them from her own page in the «Kabinetim» lesson.
await hr("/documents/batch", { method: "POST", body: { savedTemplateId: house, agentIds: [id["Aynur Məmmədova"]] } })
const order = { issuedOn: back(1) }
await send("Lalə Rzayeva", { source: "template", templateKey: "trip", fields: { ...order, number: "7-E", destination: "Gəncə", from: back(2), to: back(1), purpose: "Gəncə filialında kadr sənədlərinin yoxlanması" } }); await sign("Lalə Rzayeva")
await send("Vüsal Kərimov", { source: "template", templateKey: "thanks", fields: { ...order, number: "3-Ş", reason: "anbarda illik sayımı vaxtından əvvəl bitirib" } }); await sign("Vüsal Kərimov")
// One needs help: Rauf does not agree with the words.
await send("Rauf Əliyev", { source: "template", templateKey: "reprimand", fields: { ...order, number: "2-T", happenedOn: back(1), reason: "xəbərdarlıq etmədən işə 25 dəqiqə gecikib", explainedOn: TODAY } })
await call(`/api/v1/sign/${linkOf("Rauf Əliyev")}/decline`, { method: "POST", token: "none", body: { reason: "Müştəri görüşündə idim, izahatı yazmışam" } })
// Nigar's leave has its order: the tile says it is ready to be signed.
const rest = (await rows(`SELECT id FROM mtm_hrm_requests WHERE "organizationId" = $1 AND "agentId" = $2 AND status::text = 'APPROVED' LIMIT 1`, ORG, id["Nigar Səfərova"]))[0]
await hr("/leave/orders", { method: "POST", body: { leaveRequestId: rest.id, number: "46-M", issuedOn: back(7) } })
// A certificate given last week, so the next number is not the first.
await hr("/certificates", { method: "POST", body: { agentId: id["Orxan Quliyev"], kind: "work", addressee: "səfirlik", number: "4-A", issuedOn: back(5), delivery: "file" } })
step("papers")
if (MODE === "year" || MODE === "books") {
  const gone = (await hr("/employees/new", { method: "POST", body: { name: "Samir Quluzadə", phone: "+994500000290", position: "Satış meneceri", hireDate: "2025-03-03", departmentId: departments[DEPARTMENT["Satış"]], teamId: sections["Satış"] } })).agentId
  const [hired] = await rows(`SELECT id FROM workforce_employment_events WHERE "organizationId" = $1 AND "agentId" = $2 ORDER BY "effectiveAt" DESC LIMIT 1`, ORG, gone)
  await hr("/employees/history", { method: "POST", body: { clientRequestId: randomUUID(), agentId: gone, kind: "TERMINATION", date: `${TODAY.slice(0, 4)}-09-17`, previousEventId: hired.id, reason: "Öz istəyi ilə" } })
  await sql(`UPDATE mtm_agents SET status = 'INACTIVE' WHERE id = $1`, gone)
  await record(["Orxan Quliyev"], "ANNUAL_LEAVE", next(5), next(9), "Əmək məzuniyyəti")
  await record(["Kamran Hüseynov"], "ANNUAL_LEAVE", next(7), next(11), "Əmək məzuniyyəti")
  await hr("/payroll/month", { method: "PUT", body: { month: from.slice(0, 7), rules: { sector: "private" } } })
  // Every month from the first salaries to the last one that is over: two of them can be compared.
  for (let month = from.slice(0, 7); month < TODAY.slice(0, 7); month = add(`${month}-01`, 31).slice(0, 7)) {
    const page = () => hr(`/payroll?month=${month}`), asked = (await page()).people.flatMap((one) => one.questions.map((question) => [question.kind, one.id]))
    for (const kind of new Set(asked.map(([one]) => one))) await hr("/payroll/answers", { method: "POST", body: { month, kind, common: true, ids: asked.filter(([one]) => one === kind).map(([, who]) => who) } })
    await hr("/payroll/approve", { method: "POST", body: { month, seal: (await page()).seal } })
  }
  step("the year")
}
if (MODE === "books") {
  const units = (await hr(`/payroll/books?month=${add(`${TODAY.slice(0, 7)}-01`, -1).slice(0, 7)}`)).units
  await hr("/payroll/books", { method: "PUT", body: { units: Object.fromEntries(units.map(({ unit }) => [unit, unit === "Kommersiya" ? "sales" : "office"])) } })
  const made = await call("/api/v1/accounting/legal-entities", { method: "POST", body: { shortName: "Nümunə MMC", fullName: "«Nümunə» Məhdud Məsuliyyətli Cəmiyyəti", name: "Nümunə MMC", prefix: "NM", voen: "1700123461", bankName: "Nümunə Bank ASC", bankAccount: "", address: "Bakı, Nizami küç. 45", phone: "+994 12 555 01 01" } })
  const entity = made.data?.legalEntity ?? made.data?.organization ?? made.data
  const opened = await call("/api/v1/accounting/bank-accounts", { method: "POST", body: { legalEntityId: entity.id, kind: "settlement", bankName: "Nümunə Bank ASC", accountNumber: "AZ21NABZ00000000137010001944" } })
  const account = opened.data?.account ?? opened.data?.bankAccount ?? opened.data
  // What the taxes are paid from: with nothing on the account the payment would speak of a shortage.
  await call("/api/v1/accounting/payments/bank_in", { method: "POST", body: { legalEntityId: entity.id, bankAccountId: account.id, operation: "other_in", date: `${add(TODAY, -20)}T10:00:00`, amount: "48000", costAccount: "301.09", post: true } })
  step("the books")
}
console.log(JSON.stringify({ organization: ORG, slug: SLUG, login: LOGIN, tz: TZ, today: TODAY, clock: CLOCK, people: PEOPLE.length, workdays: workdays.length }))
await db.$disconnect()
