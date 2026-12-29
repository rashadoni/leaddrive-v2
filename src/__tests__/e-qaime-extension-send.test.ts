// @vitest-environment jsdom
/**
 * The LeadDrive extension writing drafts on the tax portal and asking for the signature: the real etaxes.js in jsdom,
 * against a stand-in of the portal that behaves as its own page code expects (docs/mockups/e-qaime-send).
 *  - Nothing is written in another company's cabinet, and nothing is signed without a press.
 *  - The number is told to LeadDrive before the draft is written; after a break the draft already there is found, not doubled.
 *  - A refusal is carried in the portal's words; a portal that is down decides nothing.
 *  - «Signed» is what the portal shows among the sent, and that card goes to LeadDrive.
 */
import { readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const EXT = path.join(process.cwd(), "extensions/e-qaime")
const OURS = "1700987651"
type Job = { id: string; invoice: string; customer: string; total: number; state: string; serial: string | null; portalId: string | null; draft: Record<string, unknown> }
let queue: Job[]
let portal: { drafts: { id: string; serialNumber: string }[]; sent: string[]; log: string[]; signs: unknown[]; refuse: null | { status: number; body: unknown }; loseAnswer: boolean; signed: boolean }
let told: [string, Record<string, unknown>][]
let imported: { invoices: { serialNumber: string; direction: string }[] }[]
let panel: ShadowRoot
let toPage: ((message: unknown, sender: unknown, reply: (answer: unknown) => void) => unknown)[]

const pass = (claims: Record<string, unknown>) => `x.${Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 3600, authtype: "asanImza", organizationName: "Nümunə Reklam", voen: OURS, ...claims })).toString("base64url")}.y`
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const card = (serialNumber: string) => ({ id: `sent-${serialNumber}`, serialNumber, status: "onApproval", kind: "defaultInvoice", type: "current", createdAt: "29-12-2026 12:00:00", sender: { tin: OURS, name: "Nümunə" }, receiver: { tin: "1701100021", name: "Bərəkət" }, items: [{ productName: "Çap", productGroup: { code: "4911109000" }, quantity: 1, pricePerUnit: 100, cost: 100, vat18: 100 }] })

async function atPortal(url: string, init: RequestInit = {}): Promise<Response> {
  const at = url.replace("https://new.e-taxes.gov.az", "").split("?")[0]
  const body = init.body ? JSON.parse(String(init.body)) : null
  portal.log.push(`${init.method ?? "GET"} ${at.replace("/api/po/", "")}`)
  expect(new Headers(init.headers).get("x-authorization")).toMatch(/^Bearer x\./)
  if (at.endsWith("/generateSerialNumber/defaultInvoice")) return reply(200, { serialNumber: `MT26120046130${portal.log.filter((line) => line.includes("generateSerial")).length}` })
  if (at.endsWith("/v2/invoice") && init.method === "POST") {
    if (portal.refuse) return reply(portal.refuse.status, portal.refuse.body)
    portal.drafts.push({ id: `d-${portal.drafts.length + 1}`, serialNumber: body.serialNumber })
    if (portal.loseAnswer) { portal.loseAnswer = false; throw new TypeError("Failed to fetch") }
    return reply(200, { id: portal.drafts.at(-1)!.id })
  }
  if (at.endsWith("/invoice/find.draft")) return reply(200, { invoices: portal.drafts.filter((one) => body.serialNumber.includes(one.serialNumber)) })
  if (at.endsWith("/sign/withAsanImza")) { portal.signs.push(body); if (portal.signed) portal.sent = portal.drafts.filter((one) => body.invoiceIds.includes(one.id)).map((one) => one.serialNumber); return reply(200, { verificationCode: "4821" }) }
  if (at.endsWith("/invoice/find.outbox")) return reply(200, { invoices: portal.sent.filter((serial) => body.serialNumber.includes(serial)).map(card) })
  if (/\/v2\/invoice\/sent-/.test(at)) return reply(200, card(at.split("sent-")[1]))
  if (at.endsWith("/productGroups/find")) return reply(200, { groups: [{ code: "9959121100", type: "service", name: { az: "Audiovizual montaj işləri" } }] })
  throw new Error(`unknown ${at}`)
}

beforeEach(() => {
  vi.useFakeTimers()
  queue = [1, 2].map((n) => ({ id: `s${n}`, invoice: `INV-${n}`, customer: `Müştəri ${n}`, total: 118, state: "ready", serial: null, portalId: null, draft: { kind: "defaultInvoice", items: [n] } }))
  portal = { drafts: [], sent: [], log: [], signs: [], refuse: null, loseAnswer: false, signed: true }
  told = []; imported = []; toPage = []
  const attach = Element.prototype.attachShadow
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element) { panel = attach.call(this, { mode: "open" }); return panel })
  const kept = new Map<string, string>([["aztax-jwt", pass({})]])
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) })
  vi.stubGlobal("fetch", vi.fn(atPortal))
  vi.stubGlobal("chrome", { runtime: {
    getURL: (file: string) => file,
    onMessage: { addListener: (listen: (typeof toPage)[number]) => toPage.push(listen) },
    sendMessage: async (message: { type: string; id: string; body: never }) => {
      const ok = (data: unknown) => ({ ok: true, status: 200, json: { data } })
      if (message.type === "ld-session") return ok({ organization: "Nümunə", user: "Aysel", canImport: true })
      if (message.type === "ld-queue") return ok({ own: { name: "Nümunə Reklam", voen: OURS }, jobs: structuredClone(queue) })
      if (message.type === "take-auto-sync") return { ok: true, json: { autoSync: false, autoSend: true } }
      if (message.type === "ld-import") { imported.push(message.body); const done = (message.body as { invoices: { serialNumber: string }[] }).invoices.map((one) => one.serialNumber); queue = queue.filter((job) => !done.includes(job.serial ?? "")); return ok([]) }
      if (message.type === "ld-said") {
        const [job, word] = [queue.find((one) => one.id === message.id)!, message.body as Record<string, string>]
        told.push([message.id, word])
        if (word.step === "number" && !job.serial) Object.assign(job, { state: "loading", serial: word.serial })
        if (word.step === "loaded") Object.assign(job, { state: "loaded", portalId: word.portalId })
        if (word.step === "refused") queue = queue.filter((one) => one !== job)
        return ok({ serial: job.serial })
      }
      return null
    },
  } })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.documentElement.querySelectorAll(":scope > div").forEach((node) => node.remove()); delete (window as { __leaddriveEqaime?: boolean }).__leaddriveEqaime })

/** The person opens the portal from LeadDrive, signed in already. */
async function openPortal(claims: Record<string, unknown> = {}) {
  localStorage.setItem("aztax-jwt", pass(claims))
  // The page's own scripts, in the order of the manifest.
  for (const file of ["core.js", "etaxes.js"]) new Function("module", readFileSync(path.join(EXT, file), "utf8")).call(window, undefined)
  await vi.advanceTimersByTimeAsync(3000)
}
const status = () => panel.querySelector(".status")!.textContent
const press = async (name: string, ms = 3000) => { (panel.querySelector(name) as HTMLButtonElement).click(); await vi.advanceTimersByTimeAsync(ms) }
const shown = (name: string) => !panel.querySelector(name)!.classList.contains("hidden")

describe("the drafts", () => {
  it("are written as soon as the company is in, number first, and wait for the press of a person", async () => {
    await openPortal()
    expect(told).toEqual([
      ["s1", { step: "number", serial: "MT261200461301" }], ["s1", { step: "loaded", portalId: "d-1" }],
      ["s2", { step: "number", serial: "MT261200461302" }], ["s2", { step: "loaded", portalId: "d-2" }],
    ])
    expect([status(), shown(".send-sign"), shown(".send-load")]).toEqual(["Portalda 2 qaralama var. İmzanız qalıb.", true, false])
    expect(portal.signs).toEqual([])
  })

  it("nothing is written in another company's cabinet", async () => {
    await openPortal({ voen: "1701999002" })
    expect(portal.log).toEqual([])
    expect(status()).toContain("başqa şirkətin kabineti")
  })

  it("an answer lost on the way does not make a second draft", async () => {
    queue = [queue[0]]
    portal.loseAnswer = true
    await openPortal()
    expect([status(), told.map(([, word]) => word.step)]).toEqual([expect.stringContaining("Dayandı"), ["number"]])
    await press(".send-load")
    expect(portal.drafts).toHaveLength(1)
    expect(told.at(-1)).toEqual(["s1", { step: "loaded", portalId: "d-1" }])
    expect(portal.log.filter((line) => line.includes("generateSerial"))).toHaveLength(1)
  })

  it("a refusal goes to LeadDrive in the portal's words; a portal that is down decides nothing", async () => {
    portal.refuse = { status: 400, body: { message: { az: "Malın kodu düzgün deyil", ru: "Неверный код" } } }
    await openPortal()
    expect(told.filter(([, word]) => word.step === "refused").map(([, word]) => word.reason)).toEqual(["Malın kodu düzgün deyil", "Malın kodu düzgün deyil"])
    expect([status(), shown(".send")]).toEqual(["Portal qəbul etmədi: 2. Səbəbi LeadDrive-da yazılıb.", false])
  })
  it("…and is asked again later", async () => {
    portal.refuse = { status: 503, body: {} }
    await openPortal()
    expect(told.map(([, word]) => word.step)).toEqual(["number"])
    expect(shown(".send-load")).toBe(true)
  })
})

describe("the signature", () => {
  it("one request for all of them, the code to compare, and the signed cards to LeadDrive", async () => {
    await openPortal()
    await press(".send-sign", 1000)
    expect(status()).toContain("Yoxlama kodu: 4821")
    await vi.advanceTimersByTimeAsync(6000)
    expect(portal.signs).toEqual([{ type: "send", invoiceIds: ["d-1", "d-2"] }])
    expect(imported.flatMap((one) => one.invoices.map((invoice) => [invoice.serialNumber, invoice.direction]))).toEqual([["MT261200461301", "outbox"], ["MT261200461302", "outbox"]])
    expect([status(), shown(".send")]).toEqual(["İmzalandı və göndərildi: 2.", false])
  })
  it("not confirmed in the phone: said, the drafts stay and may be signed again", async () => {
    portal.signed = false
    await openPortal()
    await press(".send-sign", 190_000)
    expect([status(), shown(".send-sign"), imported]).toEqual([expect.stringContaining("İmza gəlmədi"), true, []])
  })
  it("who came in without ASAN İmza is told where to sign, and no request leaves", async () => {
    await openPortal({ authtype: "sima" })
    await press(".send-sign")
    expect(portal.signs).toEqual([])
    expect(status()).toContain("Qaralamalar")
  })
})

it("a tax code is looked for through the open tab", async () => {
  await openPortal()
  const answer = await new Promise((resolve) => { toPage[0]({ type: "find-code", text: "montaj" }, {}, resolve) })
  expect(answer).toEqual({ ok: true, codes: [{ code: "9959121100", type: "service", name: "Audiovizual montaj işləri" }] })
})
