// @vitest-environment jsdom
/**
 * An employee's own section, /mtm/agents/[id] (owner, 2026-10-02): «менеджер,
 * переходя в раздел агента, мог привязывать либо отвязывать клиентов» and
 * «заходя к агенту, могу видеть все данные по привязанным к нему клиентам».
 *
 * Before, opening an employee led to their GPS history. Their clients were
 * reachable only from the Clients page — filter by the responsible employee,
 * tick, pick the employee a second time in a dialog.
 *
 * The section, the clients explorer inside it and the assignment dialog are
 * the real components with the real message files. The server is a stand-in
 * that keeps which employees each client is attached to and answers the way
 * the routes do: the list honours ownerAgentId / notAgentId / assignmentState /
 * search, the preview refuses a target who is not an active field agent,
 * attaching ADDS an employee and detaching removes one (owner, 2026-10-06: a
 * client may have several). Those rules themselves are proved on a real
 * Postgres in mtm-contact-categories-postgres.test.ts; here every check reads
 * the rendered page or the request it sent.
 */
import { act, createElement, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl"
import { MtmAgentSection } from "@/components/mtm/agent-section"
import { MtmContactExplorer } from "@/components/mtm/contact-explorer"
import { agentOwnRows, buildAgentClientPicker } from "@/lib/mtm/agent-client-picker"

const navigation = vi.hoisted(() => ({ search: "", replace: vi.fn(), push: vi.fn() }))

vi.mock("@/hooks/use-agent-sections", () => ({ useAgentSections: () => ({ planograms: true, orders: true }) }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigation.replace, push: navigation.push, refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/mtm/agents/agent-anar",
  useSearchParams: () => new URLSearchParams(navigation.search),
}))
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children?: ReactNode; href: string; [key: string]: unknown }) =>
    createElement("a", { href, ...props }, children),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

const IntlProvider = NextIntlClientProvider as FunctionComponent<
  Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }
>

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Agent = { id: string; name: string; role: string; status: string }
/** `owners`: everyone the client is attached to, the responsible one first. */
type Client = { id: string; name: string; specialty: string; workplace: string; phone: string; owners: string[] }
type Call = { url: string; method: string; body: Record<string, unknown> | null }

const ANAR: Agent = { id: "agent-anar", name: "Anar Məmmədov", role: "AGENT", status: "ACTIVE" }
const LEYLA: Agent = { id: "agent-leyla", name: "Leyla Həsənova", role: "AGENT", status: "ACTIVE" }
const TOGRUL: Agent = { id: "agent-togrul", name: "Toğrul Əliyev", role: "MANAGER", status: "ACTIVE" }

let agents: Agent[] = []
let clients: Client[] = []
let calls: Call[] = []
let canTransfer = true
let root: Root | null = null

function seed() {
  agents = [ANAR, LEYLA, TOGRUL]
  clients = [
    { id: "c-aysel", name: "Aysel Quliyeva", specialty: "Kardioloq", workplace: "Mərkəzi Klinika", phone: "+994501112233", owners: [ANAR.id] },
    { id: "c-rauf", name: "Rauf Əliyev", specialty: "Onkoloq", workplace: "Milli Onkologiya Mərkəzi", phone: "+994502223344", owners: [ANAR.id] },
    { id: "c-nigar", name: "Nigar Səfərova", specialty: "Əczaçı", workplace: "Zeytun Aptek 1", phone: "+994503334455", owners: [] },
    { id: "c-kamran", name: "Kamran Hüseynov", specialty: "Terapevt", workplace: "Bona Dea Hospital", phone: "+994504445566", owners: [LEYLA.id] },
  ]
}

function contactRow(client: Client) {
  return {
    id: client.id,
    externalCode: null,
    displayName: client.name,
    type: "DOCTOR",
    status: "ACTIVE",
    specialtyCode: null,
    specialtyName: client.specialty,
    qualificationCategory: null,
    profile: null,
    category: "A",
    categoryCode: null,
    phone: client.phone,
    mobilePhone: null,
    workPhone: null,
    whatsappPhone: null,
    email: null,
    verificationStatus: "VERIFIED",
    workplaces: [{ id: `w-${client.id}`, isPrimary: true, customer: { id: `org-${client.id}`, code: null, name: client.workplace, objectType: "CLINIC", category: "A", address: "Nizami küçəsi 5", city: "Bakı", district: null } }],
    agentAssignments: client.owners.map((ownerId, index) => ({
      id: `as-${client.id}-${ownerId}`,
      role: index === 0 ? "PRIMARY" : "SECONDARY",
      agent: agents.find((agent) => agent.id === ownerId),
    })),
    visits: [{ id: `v-${client.id}`, status: "CHECKED_OUT", checkInAt: "2026-09-28T09:00:00.000Z", checkOutAt: "2026-09-28T09:20:00.000Z", outcome: null }],
    routePoints: [],
    coverage: { available: false, state: "NOT_APPLICABLE", period: { key: "2026-10", start: "2026-10-01", end: "2026-10-31" } },
  }
}

/** A client the way the picker's route reads it: the specialty, the place of work, the employees. */
function pickerRow(client: Client) {
  return {
    id: client.id,
    name: client.name,
    specialtyName: client.specialty,
    category: "B",
    institution: { id: `org-${client.workplace}`, name: client.workplace, address: "Nizami küçəsi 5", city: "Bakı", locality: null, district: null, administrativeDistrict: null, cityDistrict: null },
    agents: client.owners.map((ownerId, index) => ({ agentId: ownerId, role: index === 0 ? "PRIMARY" : "SECONDARY", name: agents.find((agent) => agent.id === ownerId)?.name ?? "" })),
  }
}

function preview(body: Record<string, unknown>) {
  const ids = body.contactIds as string[]
  const target = agents.find((agent) => agent.id === body.targetAgentId) ?? null
  const rows = ids.map((contactId) => {
    const client = clients.find((item) => item.id === contactId)
    const issues: string[] = []
    if (!client) issues.push("CONTACT_NOT_AVAILABLE")
    if (body.mode === "ASSIGN" && (!target || target.status !== "ACTIVE" || target.role !== "AGENT")) issues.push("TARGET_AGENT_UNAVAILABLE")
    if (body.mode === "ASSIGN" && client?.owners.includes(String(body.targetAgentId))) issues.push("TARGET_ALREADY_ASSIGNED")
    if (body.mode === "UNASSIGN" && client) {
      if (body.sourceAgentId ? !client.owners.includes(String(body.sourceAgentId)) : client.owners.length === 0) {
        issues.push(body.sourceAgentId ? "SOURCE_NOT_ASSIGNED" : "NO_PRIMARY_ASSIGNMENT")
      }
    }
    return { contactId, displayName: client?.name ?? null, issues, assignable: issues.length === 0, hasEmployee: Boolean(client?.owners.length) }
  })
  const assignable = rows.filter((row) => row.assignable).length
  const additional = body.mode === "ASSIGN" ? rows.filter((row) => row.assignable && row.hasEmployee).length : 0
  return {
    previewToken: "p".repeat(64),
    effectiveFrom: body.effectiveFrom,
    targetAgent: target,
    summary: { selected: rows.length, assignable, excluded: rows.length - assignable, unassigned: 0, additional, openVisitConflicts: 0, routePlanConflicts: 0 },
    rows,
  }
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status })
}

function stubServer() {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
    calls.push({ url, method, body })
    const path = url.split("?")[0]
    const params = new URL(url, "http://localhost").searchParams

    if (path.startsWith("/api/v1/mtm/agents/")) {
      const agent = agents.find((item) => item.id === decodeURIComponent(path.split("/").pop() ?? ""))
      return agent
        ? json({ success: true, data: { ...agent, phone: "+994550001122", email: null, manager: { id: TOGRUL.id, name: TOGRUL.name }, team: { id: "team-1", name: "Bakı-1" } } })
        : json({ error: "Not found" }, 404)
    }
    // The agent card's list of managers, asked for when the card opens.
    if (path === "/api/v1/mtm/agents") return json({ success: true, data: { agents } })
    if (path === "/api/v1/mtm/contacts/agent-picker") {
      if (!canTransfer) return json({ error: "Forbidden", code: "MTM_CONTACT_ASSIGNMENT_FORBIDDEN" }, 403)
      const rows = clients.map(pickerRow)
      const forAgent = params.get("agentId")
      const picker = buildAgentClientPicker(forAgent && params.get("own") === "1" ? agentOwnRows(rows, forAgent) : rows, {
        specialties: params.getAll("specialty"),
        cities: params.getAll("city"),
        districts: params.getAll("district"),
      }, params.get("agentId"))
      return json({ success: true, data: { ...picker, asOf: "2026-10-02" } })
    }
    if (path === "/api/v1/mtm/contacts/facets") {
      return json({ success: true, data: { specialtyCodes: [], profiles: [], qualificationCategories: [], regions: [], administrativeDistricts: [], localities: [], cityDistricts: [], organizationKinds: [], objectTypes: [], asOf: "2026-10-02" } })
    }
    // The Panel's week of one employee, which the card's «Bu gün» reads.
    if (path === "/api/v1/mtm/week") return json({ success: true, data: {
      today: "2026-10-02",
      days: [
        { date: "2026-10-01", isToday: false, summary: { plannedStops: 6, actualStops: 6, visits: 6, unplannedVisits: 0 }, workday: { state: "CLOSED", startedAt: "2026-10-01T05:00:00Z", completedAt: "2026-10-01T14:00:00Z" } },
        { date: "2026-10-02", isToday: true, summary: { plannedStops: 8, actualStops: 3, visits: 4, unplannedVisits: 1 }, workday: { state: "ACTIVE", startedAt: "2026-10-02T05:05:00Z", completedAt: null } },
      ],
      gps: { recordedAt: new Date(Date.now() - 20 * 60_000).toISOString(), freshness: "ONLINE" },
    } })
    if (path === "/api/v1/mtm/contacts/views") return json({ success: true, data: { views: [] } })
    // «Müştərilər rəqəmlərlə» asks the same address 250 ms later: answered with the list, it threw whenever the answer came before the test ended.
    if (path === "/api/v1/mtm/contacts" && params.get("breakdown") === "1") {
      return json({ success: true, data: { total: clients.length, specialties: [], agents: [], areas: [], without: { specialty: 0, agent: 0, area: 0 }, areasCapped: false } })
    }
    if (path === "/api/v1/mtm/contacts") {
      const owner = params.get("ownerAgentId")
      const notOf = params.get("notAgentId")
      const state = params.get("assignmentState")
      const search = (params.get("search") ?? params.get("name") ?? "").toLowerCase()
      const found = clients
        .filter((client) => !owner || client.owners.includes(owner))
        .filter((client) => !notOf || !client.owners.includes(notOf))
        .filter((client) => state === "UNASSIGNED" ? client.owners.length === 0 : state === "ASSIGNED" ? client.owners.length > 0 : true)
        .filter((client) => !search || client.name.toLowerCase().includes(search))
      const limit = Number(params.get("limit") ?? "50")
      return json({ success: true, data: {
        contacts: found.slice(0, limit).map(contactRow),
        total: found.length,
        page: 1,
        limit,
        asOf: "2026-10-02",
        timezone: "Asia/Baku",
        coveragePeriod: { key: "2026-10", start: "2026-10-01", end: "2026-10-31" },
        transferSyncScopeKey: "",
        availableAgents: agents,
        capabilities: { canManage: canTransfer, canRequestChanges: false, canTransfer, actorAgentId: null, actorRole: canTransfer ? "ADMIN" : "AGENT" },
      } })
    }
    if (path === "/api/v1/mtm/contact-assignments/preview" && body) return json({ success: true, data: preview(body) })
    if (path === "/api/v1/mtm/contact-assignments" && body) {
      const result = preview(body)
      const changed = result.rows.filter((row) => row.assignable)
      for (const row of changed) {
        const client = clients.find((item) => item.id === row.contactId)
        if (!client) continue
        // Attaching adds an employee; detaching removes the named one, or everyone.
        if (body.mode === "ASSIGN") client.owners.push(String(body.targetAgentId))
        else client.owners = body.sourceAgentId ? client.owners.filter((ownerId) => ownerId !== body.sourceAgentId) : []
      }
      return json({ success: true, data: { summary: { ...result.summary, changed: changed.length }, excluded: result.rows.filter((row) => !row.assignable) } })
    }
    return json({ error: `unexpected ${method} ${url}` }, 500)
  }))
}

function messagesFor(locale: string): AbstractIntlMessages {
  return JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as AbstractIntlMessages
}

function words<T>(locale: string, namespace: string): T {
  return namespace.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], messagesFor(locale)) as T
}

function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, String(value)), template)
}

async function settle(ms = 0) {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
}

async function until(check: () => boolean, what: string) {
  for (let attempt = 0; attempt < 300 && !check(); attempt += 1) await settle(10)
  if (!check()) throw new Error(`timed out waiting for: ${what}`)
}

async function mount(element: ReactNode, locale = "az") {
  const missing: string[] = []
  const container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(createElement(IntlProvider, { locale, messages: messagesFor(locale), onError: (error) => { missing.push(error.message) } }, element))
  })
  await settle()
  return { container, missing }
}

/**
 * `find: "list"` opens the attach tab on the whole list rather than on the
 * picker; `more` adds clients to the seeded four.
 */
/**
 * His own tab opens on the tiles of his specialties since 2026-11-11; the
 * tests of the list ask for it by the address (`find=list`), as the switch
 * does. `find: "none"` opens the page as a link without one does.
 */
async function openSection(options: { agentId?: string; tab?: "attach"; find?: "list" | "place" | "none"; locale?: string; more?: Client[] } = {}) {
  seed()
  clients.push(...(options.more ?? []))
  stubServer()
  const find = options.find ?? (options.tab ? undefined : "list")
  navigation.search = [options.tab ? `tab=${options.tab}` : "", find && find !== "none" ? `find=${find}` : ""].filter(Boolean).join("&")
  return mount(createElement(MtmAgentSection, { agentId: options.agentId ?? ANAR.id }), options.locale)
}

async function click(element: Element | null | undefined) {
  if (!element) throw new Error("nothing to click")
  await act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })) })
}

function buttonNamed(container: HTMLElement, name: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === name)
}

async function choose(container: HTMLElement, testId: string, value: string) {
  const select = container.querySelector<HTMLSelectElement>(`select[data-testid='${testId}']`)
  if (!select) throw new Error(`no select ${testId}`)
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
}

async function type(container: HTMLElement, testId: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`input[data-testid='${testId}']`)
  if (!input) throw new Error(`no input ${testId}`)
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
  await act(async () => {
    setValue?.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

function columns(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("thead th")).map((cell) => cell.textContent ?? "")
}

/** The desktop table and the phone cards render the same rows; read the table. */
function tableRows(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll("tbody tr")).map((row) => row.textContent ?? "")
}

function listCalls(): URLSearchParams[] {
  return calls.filter((call) => call.url.startsWith("/api/v1/mtm/contacts?")).map((call) => new URL(call.url, "http://localhost").searchParams)
}

function posts(path: string): Array<Record<string, unknown>> {
  return calls.filter((call) => call.method === "POST" && call.url === path).map((call) => call.body ?? {})
}

async function tick(container: HTMLElement, clientId: string) {
  const box = container.querySelector<HTMLInputElement>(`tbody [data-testid='mtm-contact-select-${clientId}']`)
  if (!box) throw new Error(`no checkbox for ${clientId}`)
  await act(async () => { box.click() })
}

/** Walk the assignment dialog: review, then apply. The reason is already filled in. */
async function confirmAssignment(container: HTMLElement, locale = "az") {
  const dialog = words<{ review: string; apply: string }>(locale, "mtmContactExplorer.assignment")
  await click(buttonNamed(container, dialog.review))
  await until(() => posts("/api/v1/mtm/contact-assignments/preview").length > 0 && Boolean(buttonNamed(container, fill(dialog.apply, { count: 1 }))), "the preview")
  await click(buttonNamed(container, fill(dialog.apply, { count: 1 })))
  await until(() => posts("/api/v1/mtm/contact-assignments").length > 0, "the assignment to be applied")
  await settle(30)
}

afterEach(async () => {
  await act(async () => { root?.unmount() })
  root = null
  calls = []
  canTransfer = true
  navigation.search = ""
  navigation.replace.mockClear()
  vi.unstubAllGlobals()
  document.body.innerHTML = ""
})

describe("an employee's own section", () => {
  it("shows the employee and every client assigned to them, with the client's data", async () => {
    const { container } = await openSection()
    const section = words<{ tabAssignedCount: string }>("az", "mtmAgentSection")
    await until(() => tableRows(container).length === 2, "the employee's two clients")

    expect(container.querySelector("h1")?.textContent).toBe(ANAR.name)
    // Only this employee's clients were asked for, and only they are listed.
    expect(listCalls()[0].get("ownerAgentId")).toBe(ANAR.id)
    const rows = tableRows(container)
    expect(rows.some((row) => row.includes("Aysel Quliyeva") && row.includes("Kardioloq") && row.includes("Mərkəzi Klinika") && row.includes("+994501112233"))).toBe(true)
    expect(rows.some((row) => row.includes("Rauf Əliyev") && row.includes("Onkoloq") && row.includes("Milli Onkologiya Mərkəzi"))).toBe(true)
    expect(rows.join(" ")).not.toContain("Kamran Hüseynov")
    expect(rows.join(" ")).not.toContain("Nigar Səfərova")
    expect(container.querySelector("[data-testid='mtm-agent-tab-assigned']")?.textContent).toBe(fill(section.tabAssignedCount, { count: 2 }))
    // The Clients page's own chrome stays on the Clients page.
    expect(container.querySelector("[data-testid='mtm-contact-owner']")).toBeNull()
    expect(calls.some((call) => call.url.startsWith("/api/v1/mtm/contacts/views"))).toBe(false)
    expect(navigation.replace).not.toHaveBeenCalled()
  })

  // Audit 2026-12-28: the card showed no day, plan, visits or last signal — what a manager opens it for.
  it("says how the employee's day goes: the plan, the visits, the week and the last signal", async () => {
    const { container } = await openSection()
    await until(() => container.querySelector("[data-testid='mtm-agent-today']") !== null, "the day block")
    const today = words<Record<string, string>>("az", "mtmAgentSection.today")
    const text = (id: string) => container.querySelector(`[data-testid='${id}']`)?.textContent ?? ""
    expect(text("mtm-agent-today-plan")).toContain("3/8")
    expect(text("mtm-agent-today-visits")).toContain(fill(today.unplanned, { count: 1 }))
    expect(text("mtm-agent-today-week")).toContain("10")
    expect(text("mtm-agent-today-signal")).toContain(fill(today.signalMinutes, { count: 20 }))
    expect(container.querySelector("[data-testid='mtm-agent-today-open-week']")?.getAttribute("href")).toBe(`/mtm?weekAgentId=${ANAR.id}`)
    expect(calls.some((call) => call.url.startsWith(`/api/v1/mtm/week?agentId=${ANAR.id}`))).toBe(true)
  })

  it("detaches a ticked client from the employee", async () => {
    const { container } = await openSection()
    const scope = words<{ unassignFrom: string; unassignReason: string }>("az", "mtmContactExplorer.agentScope")
    const section = words<{ tabAssignedCount: string }>("az", "mtmAgentSection")
    await until(() => tableRows(container).length === 2, "the employee's clients")

    await tick(container, "c-rauf")
    await click(buttonNamed(container, fill(scope.unassignFrom, { name: ANAR.name })))
    await confirmAssignment(container)

    const sent = posts("/api/v1/mtm/contact-assignments")[0]
    // Detaching here means THIS employee, not everyone the client has.
    expect(sent).toMatchObject({ mode: "UNASSIGN", contactIds: ["c-rauf"], targetAgentId: null, sourceAgentId: ANAR.id, reason: fill(scope.unassignReason, { name: ANAR.name }) })
    expect(clients.find((client) => client.id === "c-rauf")?.owners).toEqual([])
    await until(() => tableRows(container).length === 1, "the list without the detached client")
    expect(tableRows(container)[0]).toContain("Aysel Quliyeva")
    expect(container.querySelector("[data-testid='mtm-agent-tab-assigned']")?.textContent).toBe(fill(section.tabAssignedCount, { count: 1 }))
  })

  it("opens the attach tab through the address, so a client card can return to it", async () => {
    const { container } = await openSection()
    await until(() => tableRows(container).length === 2, "the employee's clients")

    await click(container.querySelector("[data-testid='mtm-agent-tab-attach']"))

    expect(navigation.replace).toHaveBeenCalledWith("/mtm/agents/agent-anar?tab=attach", { scroll: false })
  })

  it("attaches a ticked client to this employee without asking who to", async () => {
    const { container } = await openSection({ tab: "attach", find: "list" })
    const scope = words<{ assignTo: string; assignReason: string }>("az", "mtmContactExplorer.agentScope")
    const section = words<{ tabAssignedCount: string }>("az", "mtmAgentSection")
    await until(() => tableRows(container).length === 2, "everyone this employee does not have yet")

    // Every client the employee does not have — with an employee or without.
    // The tab used to open on clients nobody had: empty wherever all had someone.
    const asked = listCalls().at(-1)
    expect(asked?.get("notAgentId")).toBe(ANAR.id)
    expect(asked?.get("assignmentState")).toBeNull()
    expect(asked?.get("ownerAgentId")).toBeNull()
    expect(tableRows(container).map((row) => row.includes("Nigar Səfərova") || row.includes("Kamran Hüseynov"))).toEqual([true, true])
    // The field that narrows the list to one colleague's clients is in sight.
    expect(container.querySelector("[data-testid='mtm-contact-whose']")).not.toBeNull()
    await until(() => container.querySelector("[data-testid='mtm-agent-tab-assigned']")?.textContent === fill(section.tabAssignedCount, { count: 2 }), "the employee's client count")

    await tick(container, "c-nigar")
    await click(buttonNamed(container, fill(scope.assignTo, { name: ANAR.name })))
    // The employee is fixed: their name is shown, there is no list to choose from.
    expect(container.querySelector("[data-testid='contact-assignment-target-locked']")?.textContent).toBe(ANAR.name)
    expect(container.querySelector("select#contact-assignment-target")).toBeNull()
    await confirmAssignment(container)

    const sent = posts("/api/v1/mtm/contact-assignments")[0]
    expect(sent).toMatchObject({ mode: "ASSIGN", contactIds: ["c-nigar"], targetAgentId: ANAR.id, reason: fill(scope.assignReason, { name: ANAR.name }) })
    expect(clients.find((client) => client.id === "c-nigar")?.owners).toEqual([ANAR.id])
    await until(() => container.querySelector("[data-testid='mtm-agent-tab-assigned']")?.textContent === fill(section.tabAssignedCount, { count: 3 }), "the count after attaching")
    await until(() => tableRows(container).length === 1, "the attached client to leave the list of those not attached yet")
  })

  // Owner, 2026-10-04, in front of this list on prod: «как понять, привязаны ли
  // эти клиенты к агенту или нет… не понятно, кому привязаны, какая-то каша».
  it("says whose clients the list holds — above it, over the table and in every row", async () => {
    const { container } = await openSection({ locale: "ru" })
    const scope = words<{ assignedTitle: string; assignedHow: string; assignedTotal: string; ownerColumn: string }>("ru", "mtmContactExplorer.agentScope")
    await until(() => tableRows(container).length === 2, "the employee's two clients")

    const explainer = container.querySelector("[data-testid='mtm-agent-scope-explainer']")?.textContent ?? ""
    expect(explainer).toContain(fill(scope.assignedTitle, { name: ANAR.name }))
    expect(explainer).toContain(fill(scope.assignedHow, { name: ANAR.name }))
    expect(container.querySelector("[data-testid='mtm-contact-result-count']")?.textContent).toBe(fill(scope.assignedTotal, { name: ANAR.name, count: 2 }))
    // The employee stands right after the client in every row.
    expect(columns(container)[2]).toBe(scope.ownerColumn)
    for (const id of ["c-aysel", "c-rauf"]) {
      expect(container.querySelector(`tbody [data-testid='mtm-contact-owner-${id}']`)?.textContent).toBe(ANAR.name)
    }
  })

  it("after a tick says how many clients are chosen and that none is deleted, in plain words", async () => {
    const { container } = await openSection({ locale: "ru" })
    const scope = words<{ selected: string; selectionNote: string }>("ru", "mtmContactExplorer.agentScope")
    const explorer = words<{ assignmentBoundary: string; selection: { custom: string } }>("ru", "mtmContactExplorer")
    await until(() => tableRows(container).length === 2, "the employee's clients")

    await tick(container, "c-rauf")

    const text = container.textContent ?? ""
    expect(text).toContain(fill(scope.selected, { count: 1 }))
    expect(text).toContain(scope.selectionNote)
    expect(text).not.toContain(explorer.assignmentBoundary)
    expect(text).not.toContain(explorer.selection.custom)
  })

  it("keeps the two tab names apart: one is a list, the other an action", async () => {
    for (const locale of ["ru", "az", "en"]) {
      const section = words<{ tabAssigned: string; tabAttach: string }>(locale, "mtmAgentSection")
      const first = (text: string) => text.trim().split(/\s+/)[0].toLowerCase().slice(0, 6)
      // «Привязанные клиенты» next to «Привязать клиентов» read as one button twice.
      expect([locale, first(section.tabAssigned) === first(section.tabAttach)]).toEqual([locale, false])
    }
  })

  it("leaves the coverage column and the audit dates to the Clients page", async () => {
    const section = await openSection({ locale: "ru" })
    const explorer = words<{ coverage: string; asOf: string }>("ru", "mtmContactExplorer")
    await until(() => tableRows(section.container).length === 2, "the employee's clients")
    expect(columns(section.container)).not.toContain(explorer.coverage)
    expect(section.container.textContent).not.toContain(fill(explorer.asOf, { date: "2026-10-02" }))
    await act(async () => { root?.unmount() })
    document.body.innerHTML = ""
    calls = []

    seed()
    stubServer()
    navigation.search = ""
    const page = await mount(createElement(MtmContactExplorer), "ru")
    await until(() => tableRows(page.container).length === 4, "every client")
    expect(columns(page.container)).toContain(explorer.coverage)
    expect(page.container.textContent).toContain(fill(explorer.asOf, { date: "2 октября 2026 г." }))
  })

  it("still says whose clients they are when the list is narrowed", async () => {
    const { container } = await openSection({ locale: "ru" })
    const scope = words<{ assignedFound: string }>("ru", "mtmContactExplorer.agentScope")
    await until(() => tableRows(container).length === 2, "the employee's clients")

    await type(container, "mtm-contact-name", "Aysel")

    await until(() => tableRows(container).length === 1, "the narrowed list")
    expect(container.querySelector("[data-testid='mtm-contact-result-count']")?.textContent).toBe(fill(scope.assignedFound, { name: ANAR.name, count: 1 }))
    // A narrowed list is not the employee's client count.
    const section = words<{ tabAssignedCount: string }>("ru", "mtmAgentSection")
    expect(container.querySelector("[data-testid='mtm-agent-tab-assigned']")?.textContent).toBe(fill(section.tabAssignedCount, { count: 2 }))
  })

  it("on the attach tab shows whose every client is now, and narrows to one colleague's or to nobody's with one field", async () => {
    const { container } = await openSection({ tab: "attach", find: "list", locale: "ru" })
    const scope = words<{ candidatesTitle: string; candidatesTotal: string; noOwner: string }>("ru", "mtmContactExplorer.agentScope")
    await until(() => tableRows(container).length === 2, "everyone this employee does not have yet")

    expect(container.querySelector("[data-testid='mtm-agent-scope-explainer']")?.textContent).toContain(fill(scope.candidatesTitle, { name: ANAR.name }))
    expect(container.querySelector("[data-testid='mtm-contact-result-count']")?.textContent).toBe(fill(scope.candidatesTotal, { name: ANAR.name, count: 2 }))
    // Owner, 2026-10-06: «в списке уже было указано, какому агенту привязан клиент».
    expect(container.querySelector("tbody [data-testid='mtm-contact-owner-c-nigar']")?.textContent).toBe(scope.noOwner)
    expect(container.querySelector("tbody [data-testid='mtm-contact-owner-c-kamran']")?.textContent).toBe(LEYLA.name)
    // The employee is not offered their own clients.
    const offered = Array.from(container.querySelectorAll<HTMLOptionElement>("select[data-testid='mtm-contact-whose'] option")).map((option) => option.value)
    expect(offered).toContain(LEYLA.id)
    expect(offered).not.toContain(ANAR.id)

    await choose(container, "mtm-contact-whose", LEYLA.id)
    await until(() => tableRows(container).length === 1, "the colleague's client alone")
    expect(listCalls().at(-1)?.get("ownerAgentId")).toBe(LEYLA.id)
    expect(tableRows(container)[0]).toContain("Kamran Hüseynov")

    await choose(container, "mtm-contact-whose", "__nobody__")
    await until(() => tableRows(container).length === 1 && tableRows(container)[0].includes("Nigar Səfərova"), "the client nobody has")
    expect(listCalls().at(-1)?.get("assignmentState")).toBe("UNASSIGNED")
  })

  // Before 2026-10-06 this took the client away from the colleague.
  it("attaches a colleague's client as one more employee and takes nothing from the colleague", async () => {
    const attach = await openSection({ tab: "attach", find: "list", locale: "ru" })
    const scope = words<{ assignTo: string }>("ru", "mtmContactExplorer.agentScope")
    const dialog = words<{ additionalNote: string }>("ru", "mtmContactExplorer.assignment")
    await until(() => tableRows(attach.container).length === 2, "everyone this employee does not have yet")

    await tick(attach.container, "c-kamran")
    await click(buttonNamed(attach.container, fill(scope.assignTo, { name: ANAR.name })))
    const review = words<{ review: string; apply: string }>("ru", "mtmContactExplorer.assignment")
    await click(buttonNamed(attach.container, review.review))
    await until(() => Boolean(attach.container.querySelector("[data-testid='contact-assignment-additional']")), "the note that the colleague stays")
    // Said before anything is applied: the colleague keeps the client.
    expect(attach.container.querySelector("[data-testid='contact-assignment-additional']")?.textContent).toBe(fill(dialog.additionalNote, { count: 1, name: ANAR.name }))
    await click(buttonNamed(attach.container, fill(review.apply, { count: 1 })))
    await until(() => posts("/api/v1/mtm/contact-assignments").length > 0, "the attachment to be applied")
    await settle(30)

    expect(clients.find((client) => client.id === "c-kamran")?.owners).toEqual([LEYLA.id, ANAR.id])
    await act(async () => { root?.unmount() })
    document.body.innerHTML = ""

    // The employee's own list now holds the client and names both employees.
    stubServer()
    navigation.search = "find=list"
    const own = await mount(createElement(MtmAgentSection, { agentId: ANAR.id }), "ru")
    await until(() => tableRows(own.container).length === 3, "the employee's three clients")
    expect(own.container.querySelector("tbody [data-testid='mtm-contact-owner-c-kamran']")?.textContent).toBe(`${LEYLA.name}${ANAR.name}`)
  })

  it("does not tell someone who may only look how to detach a client", async () => {
    canTransfer = false
    const { container } = await openSection({ locale: "ru" })
    const scope = words<{ assignedTitle: string; assignedHow: string }>("ru", "mtmContactExplorer.agentScope")
    await until(() => tableRows(container).length === 2, "the employee's clients")

    const explainer = container.querySelector("[data-testid='mtm-agent-scope-explainer']")?.textContent ?? ""
    expect(explainer).toContain(fill(scope.assignedTitle, { name: ANAR.name }))
    expect(explainer).not.toContain(fill(scope.assignedHow, { name: ANAR.name }))
  })

  it("explains why clients cannot be attached to a manager instead of offering a list that would refuse them all", async () => {
    const { container } = await openSection({ agentId: TOGRUL.id, tab: "attach" })
    const section = words<{ attachUnavailableTitle: string }>("az", "mtmAgentSection")
    await until(() => Boolean(container.querySelector("[data-testid='mtm-agent-attach-unavailable']")), "the explanation")

    expect(container.querySelector("[data-testid='mtm-agent-attach-unavailable']")?.textContent).toContain(section.attachUnavailableTitle)
    expect(container.querySelector("[data-testid='mtm-contact-explorer']")).toBeNull()
    expect(listCalls().some((params) => params.get("assignmentState") === "UNASSIGNED")).toBe(false)
  })

  it("offers no attach or detach button to someone who may only look", async () => {
    canTransfer = false
    const { container } = await openSection()
    const scope = words<{ unassignFrom: string; transferToOther: string }>("az", "mtmContactExplorer.agentScope")
    await until(() => tableRows(container).length === 2, "the employee's clients")

    await tick(container, "c-rauf")

    expect(buttonNamed(container, fill(scope.unassignFrom, { name: ANAR.name }))).toBeUndefined()
    expect(buttonNamed(container, scope.transferToOther)).toBeUndefined()
  })

  it("says the employee was not found instead of an empty section", async () => {
    const { container } = await openSection({ agentId: "agent-gone" })
    const section = words<{ notFound: string }>("az", "mtmAgentSection")
    await until(() => Boolean(container.querySelector("[role='alert']")), "the refusal")

    expect(container.querySelector("[role='alert']")?.textContent).toContain(section.notFound)
    expect(listCalls()).toEqual([])
  })

  it.each(["en", "ru", "az"])("shows %s words, not message keys, on both tabs", async (locale) => {
    const assigned = await openSection({ locale })
    await until(() => tableRows(assigned.container).length === 2, "the employee's clients")
    await tick(assigned.container, "c-rauf")
    const assignedText = assigned.container.textContent ?? ""
    await act(async () => { root?.unmount() })
    document.body.innerHTML = ""

    const attach = await openSection({ locale, tab: "attach", find: "list" })
    await until(() => tableRows(attach.container).length === 2, "everyone this employee does not have yet")
    await tick(attach.container, "c-nigar")
    const attachText = attach.container.textContent ?? ""
    await act(async () => { root?.unmount() })
    document.body.innerHTML = ""

    const picker = await openSection({ locale, tab: "attach" })
    await until(() => Boolean(picker.container.querySelector("[data-testid='agent-clients-start']")), "the picker's first step")

    for (const text of [assignedText, attachText, picker.container.textContent ?? ""]) {
      expect(text).not.toContain("mtmAgentSection.")
      expect(text).not.toContain("mtmContactExplorer.")
      expect(text).not.toContain("mtmAgents.")
      expect(text).not.toContain("mtmForms.")
    }
    expect([...assigned.missing, ...attach.missing, ...picker.missing]).toEqual([])
  })
})

// Owner, 2026-10-16, in front of this page: «и где твои изменения?» — the
// agent card had the specialty → city → district picker, this page had not;
// «да, сюда тоже», «и при нажатии редактировать».
describe("the agent's page — the card's picker and its edit button", () => {
  const TERAPEVTS: Client[] = [
    { id: "c-elvin", name: "Elvin Babayev", specialty: "Terapevt", workplace: "Bona Dea Hospital", phone: "+994505556677", owners: [] },
    { id: "c-sevda", name: "Sevda Rzayeva", specialty: "Terapevt", workplace: "Mərkəzi Klinika", phone: "+994506667788", owners: [] },
  ]
  const byTestId = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid='${id}']`)
  const doctorRow = (name: string) => Array.from(document.body.querySelectorAll<HTMLElement>("[data-testid='agent-clients-doctor']")).find((row) => row.textContent?.includes(name))
  async function chooseSpecialty(label: string) {
    // The specialties are tiles with their counts (owner, 2026-11-11).
    await click(Array.from(document.body.querySelectorAll<HTMLElement>("[data-testid='agent-clients-start-choice']")).find((tile) => tile.textContent?.startsWith(label)))
    await until(() => document.body.querySelectorAll("[data-testid='agent-clients-doctor']").length > 0, `the doctors of ${label}`)
  }

  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

  it("opens «attach» on the picker, lists nobody before a specialty, and keeps the whole list one press away", async () => {
    const { container } = await openSection({ tab: "attach", locale: "ru" })
    await until(() => Boolean(byTestId("agent-clients-start")), "the picker's first step")

    expect(byTestId("mtm-agent-attach-by-place")?.getAttribute("aria-checked")).toBe("true")
    expect(document.body.querySelectorAll("[data-testid='agent-clients-doctor']")).toHaveLength(0)
    // Nothing to apply before a specialty, so no button — and no bar floating over the list (owner, 2026-11-11).
    expect(byTestId("mtm-agent-attach-submit")).toBeNull()
    expect(document.body.querySelector(".sticky")).toBeNull()
    // The picker asked about this agent, and nobody's list was loaded under it.
    expect(calls.find((call) => call.url.startsWith("/api/v1/mtm/contacts/agent-picker"))?.url).toContain(`agentId=${ANAR.id}`)
    expect(container.querySelector("[data-testid='mtm-contact-explorer']")).toBeNull()

    await click(byTestId("mtm-agent-attach-by-list"))
    expect(navigation.replace).toHaveBeenCalledWith("/mtm/agents/agent-anar?tab=attach&find=list", { scroll: false })
  })

  it("assigns the doctors ticked — nobody until somebody ticks — and then shows them as this agent's", async () => {
    await openSection({ tab: "attach", locale: "ru", more: TERAPEVTS })
    const section = words<{ attachChosen: string; attachReason: string; tabAssignedCount: string }>("ru", "mtmAgentSection")
    const forms = words<{ clientsAlreadyHere: string; clientsSelectedCount: string }>("ru", "mtmForms")
    await until(() => Boolean(byTestId("agent-clients-start")), "the picker's first step")

    await chooseSpecialty("Terapevt")
    // Nobody ticked on arrival (owner, 2026-11-11: after a reload everyone read as «added»).
    expect(byTestId("mtm-agent-attach-submit")?.textContent).toBe(fill(section.attachChosen, { count: 0 }))
    // A colleague's doctor is offered too, and stays the colleague's as well.
    expect(doctorRow("Kamran Hüseynov")?.textContent).toContain(LEYLA.name)
    await click(byTestId("agent-clients-check-all"))
    await click(doctorRow("Elvin Babayev")?.querySelector("[role='checkbox']"))
    expect(byTestId("agent-clients-summary")?.textContent).toContain(fill(forms.clientsSelectedCount, { count: 2 }))
    expect(byTestId("mtm-agent-attach-submit")?.textContent).toBe(fill(section.attachChosen, { count: 2 }))
    // In the line with the counts above the list, not in a bar floating over it.
    expect(byTestId("agent-clients-summary")?.contains(byTestId("mtm-agent-attach-submit"))).toBe(true)
    expect(document.body.querySelector(".sticky")).toBeNull()

    await click(byTestId("mtm-agent-attach-submit"))
    await until(() => posts("/api/v1/mtm/contact-assignments").length > 0, "the assignment to be applied")

    const sent = posts("/api/v1/mtm/contact-assignments/preview")[0]
    expect(sent).toMatchObject({ mode: "ASSIGN", contactIds: ["c-kamran", "c-sevda"], targetAgentId: ANAR.id, effectiveFrom: "2026-10-02", reason: section.attachReason })
    expect(clients.find((client) => client.id === "c-kamran")?.owners).toEqual([LEYLA.id, ANAR.id])
    expect(clients.find((client) => client.id === "c-sevda")?.owners).toEqual([ANAR.id])
    expect(clients.find((client) => client.id === "c-elvin")?.owners).toEqual([])
    // The result stays on the screen: the count, and the doctors greyed as this agent's.
    await until(() => byTestId("mtm-agent-tab-assigned")?.textContent === fill(section.tabAssignedCount, { count: 4 }), "the count after attaching")
    await until(() => Boolean(doctorRow("Sevda Rzayeva")?.textContent?.includes(forms.clientsAlreadyHere)), "the assigned doctor marked as the agent's")
    expect(doctorRow("Sevda Rzayeva")?.querySelector<HTMLButtonElement>("[role='checkbox']")?.getAttribute("aria-checked")).toBe("true")
    // The one taken out stays out: nothing is left to assign until it is ticked again.
    expect(byTestId("mtm-agent-attach-submit")?.textContent).toBe(fill(section.attachChosen, { count: 0 }))
    expect((byTestId("mtm-agent-attach-submit") as HTMLButtonElement).disabled).toBe(true)
  })

  // Owner, 2026-11-11: taking off lives on his own tab now, by specialty and place;
  // here his doctors are shown as his and cannot be ticked away.
  it("shows his own doctors as his, locked, and offers only the others", async () => {
    await openSection({ tab: "attach", locale: "ru" })
    const section = words<{ attachChosen: string }>("ru", "mtmAgentSection")
    const forms = words<{ clientsAlreadyHere: string; clientsTileHere: string }>("ru", "mtmForms")
    await until(() => Boolean(byTestId("agent-clients-start")), "the picker's first step")
    // Under each count: how many are his already.
    const kardio = Array.from(document.body.querySelectorAll<HTMLElement>("[data-testid='agent-clients-start-choice']")).find((tile) => tile.textContent?.startsWith("Kardioloq"))
    expect(kardio?.textContent).toContain(fill(forms.clientsTileHere, { count: 1 }))

    await chooseSpecialty("Kardioloq")
    const aysel = doctorRow("Aysel Quliyeva")!
    expect(aysel.textContent).toContain(forms.clientsAlreadyHere)
    expect(aysel.querySelector<HTMLButtonElement>("[role='checkbox']")?.disabled).toBe(true)
    await click(byTestId("agent-clients-check-all"))
    expect(byTestId("mtm-agent-attach-submit")?.textContent).toBe(fill(section.attachChosen, { count: 0 }))
    expect(posts("/api/v1/mtm/contact-assignments/preview")).toEqual([])
  })

  it("gives someone who may only look the list, not a picker that would refuse them", async () => {
    canTransfer = false
    const { container } = await openSection({ tab: "attach" })
    await until(() => tableRows(container).length === 2, "everyone this employee does not have yet")

    expect(byTestId("mtm-agent-attach-by-place")).toBeNull()
    expect(byTestId("mtm-agent-attach-submit")).toBeNull()
    expect(listCalls().at(-1)?.get("notAgentId")).toBe(ANAR.id)
  })

  it("«Edit agent» opens the agent's own card, with its Clients tab", async () => {
    await openSection({ locale: "ru" })
    const agentsWords = words<{ edit: string }>("ru", "mtmAgents")
    const forms = words<{ editAgent: string; tabClients: string; clientsPickSpecialtyFirst: string }>("ru", "mtmForms")
    await until(() => Boolean(byTestId("mtm-agent-edit")), "the edit button")

    expect(byTestId("mtm-agent-edit")?.textContent).toBe(agentsWords.edit)
    await click(byTestId("mtm-agent-edit"))
    await until(() => Boolean(document.body.querySelector<HTMLInputElement>("input#name")), "the agent's card")

    expect(document.body.textContent).toContain(forms.editAgent)
    expect(document.body.querySelector<HTMLInputElement>("input#name")?.value).toBe(ANAR.name)
    expect(byTestId("agent-form-tab-clients")?.textContent).toBe(forms.tabClients)
    await click(byTestId("agent-form-tab-clients"))
    await until(() => Boolean(byTestId("agent-clients-start")), "the card's picker")
    expect(byTestId("agent-clients-start")?.textContent).toContain(forms.clientsPickSpecialtyFirst)
  })
})

describe("the Clients page after the explorer learned about sections", () => {
  it("still offers the responsible-employee filter, saved views and the address state", async () => {
    seed()
    stubServer()
    navigation.search = ""
    const { container } = await mount(createElement(MtmContactExplorer))
    await until(() => tableRows(container).length === 4, "every client")

    // There every named field is under «more filters», closed on a fresh page
    // (owner, 2026-10-16: the page opens on the search and the chips).
    expect(container.querySelector("[data-testid='mtm-contact-owner']")).toBeNull()
    expect(container.querySelector("[data-testid='mtm-contact-assignment-state']")).toBeNull()
    await click(container.querySelector("[data-testid='mtm-contact-more-filters']"))
    expect(container.querySelector("[data-testid='mtm-contact-owner']")).not.toBeNull()
    expect(container.querySelector("[data-testid='mtm-contact-assignment-state']")).not.toBeNull()
    expect(calls.some((call) => call.url.startsWith("/api/v1/mtm/contacts/views"))).toBe(true)
    expect(listCalls()[0].get("ownerAgentId")).toBeNull()
    expect(navigation.replace).toHaveBeenCalled()
    await until(() => container.querySelector("[data-testid='mtm-contact-breakdown-total']") !== null, "the clients in figures")
  })
})

// Owner, 2026-11-11: «не только поимённо убирать клиентов от агента, но и по
// специальностям… город, район, или каких конкретных из фильтра»; the picture
// approved with «Давай» — the same steps as «attach», over his own clients.
describe("the agent's own clients by specialty and place", () => {
  const byTestId = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid='${id}']`)
  const doctors = () => Array.from(document.body.querySelectorAll<HTMLElement>("[data-testid='agent-clients-doctor']"))
  const doctorRow = (name: string) => doctors().find((row) => row.textContent?.includes(name))
  const startChoice = (label: string) => Array.from(document.body.querySelectorAll<HTMLElement>("[data-testid='agent-clients-start-choice']")).find((button) => button.textContent?.startsWith(label))
  const forms = () => words<{ clientsAll: string; clientsRemoveConfirm: string; clientsRemoveConfirmTitle: string; clientsOwnChecked: string }>("ru", "mtmForms")
  const section = () => words<{ ownRemove: string; ownMove: string; ownRemoveReason: string; ownMoveConfirm: string; ownMoveReason: string; tabAssignedCount: string }>("ru", "mtmAgentSection")

  ;(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }

  async function chooseEveryone() {
    await until(() => Boolean(byTestId("agent-clients-start")), "the picker's first step")
    await click(startChoice(forms().clientsAll))
    await until(() => doctors().length > 0, "his doctors")
  }

  it("opens on the tiles of his specialties, only his clients, all ticked, the buttons in the line with the counts — the list one press away", async () => {
    await openSection({ locale: "ru", find: "none" })
    await until(() => Boolean(byTestId("agent-clients-start")), "the tiles of his specialties")
    expect(byTestId("mtm-agent-own-by-place")?.getAttribute("aria-checked")).toBe("true")
    await click(byTestId("mtm-agent-own-by-list"))
    expect(navigation.replace).toHaveBeenCalledWith("/mtm/agents/agent-anar?find=list", { scroll: false })
    await act(async () => { root?.unmount() })
    document.body.innerHTML = ""

    await openSection({ locale: "ru", find: "none" })
    await until(() => Boolean(byTestId("agent-clients-start")), "the picker's first step")
    expect(calls.find((call) => call.url.startsWith("/api/v1/mtm/contacts/agent-picker"))?.url).toContain("own=1")
    // His two specialties and «all», nobody else's.
    const offered = Array.from(document.body.querySelectorAll("[data-testid='agent-clients-start-choice']")).map((button) => button.textContent)
    expect(offered.some((text) => text?.startsWith("Kardioloq"))).toBe(true)
    expect(offered.some((text) => text?.startsWith("Onkoloq"))).toBe(true)
    expect(offered).toHaveLength(3)

    await chooseEveryone()
    expect(doctors().map((row) => row.querySelector("[role='checkbox']")?.getAttribute("aria-checked"))).toEqual(["true", "true"])
    expect(byTestId("agent-clients-summary")?.textContent).toContain(fill(forms().clientsOwnChecked, { count: 2 }))
    expect(byTestId("mtm-agent-own-remove")?.textContent).toBe(fill(section().ownRemove, { count: 2 }))
    expect(byTestId("agent-clients-summary")?.contains(byTestId("mtm-agent-own-remove"))).toBe(true)
    expect(byTestId("agent-clients-summary")?.contains(byTestId("mtm-agent-own-move"))).toBe(true)
    expect(document.body.querySelector(".sticky")).toBeNull()
  })

  it("takes the ticked off him after asking once more — the one left unticked stays his", async () => {
    await openSection({ locale: "ru", find: "place" })
    await chooseEveryone()
    await click(doctorRow("Rauf Əliyev")?.querySelector("[role='checkbox']"))
    expect(byTestId("mtm-agent-own-remove")?.textContent).toBe(fill(section().ownRemove, { count: 1 }))

    await click(byTestId("mtm-agent-own-remove"))
    expect(document.body.textContent).toContain(forms().clientsRemoveConfirmTitle)
    expect(posts("/api/v1/mtm/contact-assignments/preview")).toEqual([])
    await click(Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent === fill(forms().clientsRemoveConfirm, { count: 1 })))
    await until(() => posts("/api/v1/mtm/contact-assignments").length > 0, "the detachment to be applied")

    expect(posts("/api/v1/mtm/contact-assignments/preview")[0]).toMatchObject({ mode: "UNASSIGN", contactIds: ["c-aysel"], targetAgentId: null, sourceAgentId: ANAR.id, reason: section().ownRemoveReason })
    expect(clients.find((client) => client.id === "c-aysel")?.owners).toEqual([])
    expect(clients.find((client) => client.id === "c-rauf")?.owners).toEqual([ANAR.id])
    await until(() => byTestId("mtm-agent-tab-assigned")?.textContent === fill(section().tabAssignedCount, { count: 1 }), "the count after taking off")
    // Asked again: only Rauf is his now.
    await until(() => doctors().length === 1 && Boolean(doctorRow("Rauf Əliyev")), "his list after taking off")
  })

  it("hands the ticked to another employee: on to her first, then off him", async () => {
    await openSection({ locale: "ru", find: "place" })
    await chooseEveryone()
    await click(byTestId("mtm-agent-own-move"))
    const target = await (async () => {
      await until(() => (byTestId("mtm-agent-own-move-target") as HTMLSelectElement | null)?.options.length === 3, "the employees to hand to")
      return byTestId("mtm-agent-own-move-target") as HTMLSelectElement
    })()
    // Not himself: the other field employees only.
    expect(Array.from(target.options).map((option) => option.value)).not.toContain(ANAR.id)
    await act(async () => {
      target.value = LEYLA.id
      target.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await click(Array.from(document.body.querySelectorAll("button")).find((button) => button.textContent === fill(section().ownMoveConfirm, { count: 2 })))
    await until(() => posts("/api/v1/mtm/contact-assignments").length === 2, "both steps to be applied")

    const [assign, unassign] = posts("/api/v1/mtm/contact-assignments/preview")
    const reason = fill(section().ownMoveReason, { from: ANAR.name, to: LEYLA.name })
    expect(assign).toMatchObject({ mode: "ASSIGN", targetAgentId: LEYLA.id, reason })
    expect(unassign).toMatchObject({ mode: "UNASSIGN", sourceAgentId: ANAR.id, reason })
    expect([...(assign.contactIds as string[])].sort()).toEqual(["c-aysel", "c-rauf"])
    expect([...(unassign.contactIds as string[])].sort()).toEqual(["c-aysel", "c-rauf"])
    expect(clients.find((client) => client.id === "c-aysel")?.owners).toEqual([LEYLA.id])
    expect(clients.find((client) => client.id === "c-rauf")?.owners).toEqual([LEYLA.id])
    await until(() => byTestId("mtm-agent-tab-assigned")?.textContent === fill(section().tabAssignedCount, { count: 0 }), "the count after handing on")
  })
})
