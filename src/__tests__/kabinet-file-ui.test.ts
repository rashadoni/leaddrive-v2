// @vitest-environment jsdom
/**
 * «Şəxsi məlumatlarım» of «Kabinetim» on the screen (mock docs/mockups/personnel-self-file, owner 2026-12-29): the real page in
 * jsdom, in Azerbaijani. Behind `fetch` stands a small server that reads every answer with the product's own rules
 * (src/lib/mtm/file-questions.ts), so a refusal here is the refusal of the real one.
 *
 *  - The day says HR ask; the link HR send opens the questions at once.
 *  - One question on the page; a wrong answer is said at its field, a secret comes back as a mask and is not sent again.
 *  - Half done, the person goes on from the same place; what HR sent back stands alone, with the reason.
 *  - A change is reported from «Mənim məlumatlarım».
 *
 * People and numbers are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { KabinetApp } from "@/components/kabinet/kabinet-app"
import { dossierView, emptyDossier } from "@/lib/mtm/employee-dossier"
import { answersForPerson, answersFromFile, docKindOf, FILE_CHANGE_TOPICS, isAnswered, questionsOfTopics, readFileAnswer, type FileAnswers, type FileQuestion, type FileTopic } from "@/lib/mtm/file-questions"
import type { KabinetPanel } from "@/lib/mtm/kabinet/panel"
import type { OwnFileRequest } from "@/lib/mtm/file-requests-store"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8")), API = "/api/v1/public/kabinet", TODAY = "2026-12-29", w = az.kabinet.file, f = az.fileQuestions

const base: KabinetPanel = {
  person: { name: "Aynur Məmmədova", position: "Marketoloq", department: "Marketinq", team: null, phone: "+994500000001", language: "az", role: "EMPLOYEE" }, company: { name: "Nümunə MMC", slug: "numune" }, timezone: "Asia/Baku",
  today: { date: TODAY, status: "NONE", startedAt: null, completedAt: null, workedSeconds: 0 }, leave: null, documents: { turn: 0, signed: 0, first: null }, requests: { pending: 0 }, file: { percent: 40, missing: 3 }, fileRequest: null, month: null, colleagues: 3, lead: null, news: null, pay: null, certificates: { waiting: 0, ready: 0 }, requestKinds: [],
}
/** The server of one person. */
let asked: { origin: "hr" | "self"; questions: FileQuestion[]; returned: OwnFileRequest["returned"]; answers: FileAnswers; photos: { front: boolean; back: boolean }; sent: boolean } | null
let sentBodies: Array<{ method: string; body: Record<string, unknown> }>
const ask = (topics: FileTopic[], over: Partial<NonNullable<typeof asked>> = {}) => { asked = { origin: "hr", questions: questionsOfTopics(topics), returned: {}, answers: {}, photos: { front: false, back: false }, sent: false, ...over } }
function view(): OwnFileRequest {
  const one = asked!, context = { today: TODAY, photos: one.photos, docKind: docKindOf(one.answers, null) }, given = answersForPerson(one.answers), start = answersFromFile(emptyDossier(), one.questions), returned = Object.keys(one.returned) as FileQuestion[]
  return { id: "r1", origin: one.origin, state: one.sent ? "sent" : returned.length ? "returned" : "asked", dueOn: one.origin === "hr" ? "2027-01-05" : null, questions: one.questions, answered: one.questions.filter((question) => !returned.includes(question) && isAnswered(question, one.answers, context)), returned: one.returned, values: Object.fromEntries(one.questions.map((question) => [question, given.values[question] ?? start[question]])), masked: given.masked, photos: one.photos, docKind: context.docKind }
}
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })
async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = String(input).replace(API, ""), method = init?.method ?? "GET"
  if (path === "/session") return answer({})
  if (path === "/panel") { const now = asked ? view() : null; return answer({ ...base, fileRequest: now ? { state: now.state, origin: now.origin, questions: now.questions.length, answered: now.answered.length, dueOn: now.dueOn } : null }) }
  if (path === "/my-data") return answer(dossierView(emptyDossier(), { version: 0, updatedAt: null, editable: false }, TODAY))
  if (path === "/file-request/photo" && method === "POST") { const side = (init!.body as FormData).get("side") as "front" | "back"; asked!.photos = { ...asked!.photos, [side]: true }; return answer(view()) }
  if (path !== "/file-request") return answer(null, 404)
  if (method === "GET") return answer({ today: TODAY, request: asked ? view() : null, changeable: asked ? [] : [...FILE_CHANGE_TOPICS] })
  const body = JSON.parse(String(init!.body)) as Record<string, unknown>; sentBodies.push({ method, body })
  if (method === "PUT") {
    const question = body.question as FileQuestion, read = readFileAnswer(question, body.value, { today: TODAY, photos: asked!.photos, docKind: docKindOf(asked!.answers, null), before: asked!.answers })
    if (!read.ok) return answer(undefined, 400, { code: "MTM_ATTENDANCE_FILE_REQUEST_INVALID", problem: `${question}.${read.problem.field}:${read.problem.code}` })
    asked!.answers = { ...asked!.answers, [question]: read.value }; delete asked!.returned[question]; asked!.sent = false
    return answer(view())
  }
  if (body.action === "change") { ask([body.topic as FileTopic], { origin: "self" }); return answer(view()) }
  if (body.action === "withdraw") { asked = null; return answer({ withdrawn: true }) }
  asked!.sent = true; return answer(view())
}

let container: HTMLDivElement, root: Root
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const wait = async (id: string) => { for (let turn = 0; turn < 60 && !at(id); turn += 1) await act(async () => { await new Promise((done) => setTimeout(done, 5)) }); expect(at(id), `«${id}» — ${container.textContent?.slice(0, 300)}`).not.toBeNull(); return at(id)! }
const press = async (target: string | HTMLElement) => { const element = typeof target === "string" ? await wait(target) : target; await act(async () => { element.click(); await Promise.resolve() }) }
const fill = async (id: string, value: string) => {
  const element = await wait(id) as HTMLInputElement, proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, value); element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true })) })
}
const chip = async (group: string, label: string) => press([...(await wait(`${group}-choice`)).querySelectorAll("button")].find((button) => button.textContent === label)!)
/** Submitting is the button's own work; jsdom does it for a button outside the form by its `form`. */
const next = () => press("kabinet-file-next")
async function open(search = "") {
  window.history.replaceState(null, "", `/kabinet/numune${search}`)
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az } as never, createElement(KabinetApp, { company: "numune" }))))
}

beforeEach(() => {
  asked = null; sentBodies = []
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal("fetch", vi.fn(serve))
  container = document.createElement("div"); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); window.localStorage.clear(); vi.unstubAllGlobals() })

describe("«Şəxsi məlumatlarım»", () => {
  it("takes the document: the photographs, the name, the numbers, and sends them", async () => {
    ask(["document"])
    await open()
    const tile = await wait("kabinet-today-file")
    expect(tile.textContent).toContain(w.hotAsked); expect(tile.textContent).toContain("0 / 3 cavab hazırdır, son gün 5 yanvar 2027")
    await press("kabinet-today-file")
    const intro = await wait("kabinet-file-intro"); expect(intro.textContent).toContain("Salam, Aynur!"); expect(container.textContent).toContain(w.seen); expect(at("kabinet-tile-me"), "the questions take the whole page").toBeNull()
    await press("kabinet-file-start")

    expect((await wait("kabinet-file-photos")).textContent).toContain("1 / 3"); expect(container.textContent).toContain("süni intellektə göndərilmir")
    await next(); expect((await wait("kabinet-file-photos")).textContent).toContain(`${f.sides.front}: ${f.problems.PHOTO}`)
    for (const side of ["front", "back"]) await act(async () => { const input = at(`kabinet-file-photo-${side}`) as HTMLInputElement; Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "a.jpg", { type: "image/jpeg" })] }); input.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((done) => setTimeout(done, 5)) })
    expect([...container.querySelectorAll(".kb-file-shot[data-kept]")]).toHaveLength(2)
    await next()

    await wait("kabinet-file-name"); await fill("kabinet-file-legalName", "Məmmədova Aynur Rəşid qızı"); await fill("kabinet-file-birthDate-day", "2"); await next()
    // Half a date is said, and the field is marked; what was typed stays.
    expect((await wait("kabinet-file-name")).textContent).toContain(f.problems.NOT_A_DAY); expect(at("kabinet-file-birthDate-day")!.getAttribute("aria-invalid")).toBe("true"); expect((at("kabinet-file-birthDate-day") as HTMLInputElement).value).toBe("2")
    await fill("kabinet-file-birthDate-month", "05"); await fill("kabinet-file-birthDate-year", "1994"); await next()

    await wait("kabinet-file-numbers"); expect(container.querySelector("svg.kb-file-sample")!.getAttribute("aria-label")).toBe(w.sampleAlt)
    await fill("kabinet-file-fin", "7test"); await fill("kabinet-file-docNumber", "AA0000001"); await next(); expect((await wait("kabinet-file-numbers")).textContent).toContain(f.problems.FIN_INVALID)
    await fill("kabinet-file-fin", "7test4p"); await next()

    const summary = await wait("kabinet-file-summary"); expect(summary.textContent).toContain("••••T4P"); expect(container.innerHTML).not.toContain("7TEST4P")
    expect(at("kabinet-file-row-name")!.textContent).toContain("Məmmədova Aynur Rəşid qızı, 2 may 1994")
    // Back to one answer and to the summary again: the secret is not asked for twice and not sent twice.
    await press("kabinet-file-row-numbers"); await wait("kabinet-file-numbers"); expect((at("kabinet-file-fin") as HTMLInputElement).value).toBe(""); expect(at("kabinet-file-numbers")!.textContent).toContain("Yazılıb: ••••T4P")
    await fill("kabinet-file-docExpiresOn-day", "14"); await fill("kabinet-file-docExpiresOn-month", "08"); await fill("kabinet-file-docExpiresOn-year", "2031"); await next(); await wait("kabinet-file-summary")
    expect(sentBodies.at(-1)).toEqual({ method: "PUT", body: { question: "numbers", value: { docExpiresOn: "2031-08-14" } } }); expect(asked!.answers.numbers).toEqual({ fin: "7TEST4P", docNumber: "AA0000001", docExpiresOn: "2031-08-14" })
    await press("kabinet-file-send"); expect((await wait("kabinet-file-sent")).textContent).toContain(w.sentText)
    await press("kabinet-file-close"); await wait("kabinet-tile-me"); expect(at("kabinet-today-file")).toBeNull(); expect(at("kabinet-tile-me")!.textContent).toContain(w.checking)
  })

  it("opens from HR's link and goes on from the same place", async () => {
    ask(["address", "emergency", "family", "education", "military", "account"])
    await open("?open=file")
    await wait("kabinet-file-intro"); expect(window.location.search, "opened again later it is the panel").toBe("")
    await press("kabinet-file-start"); await fill("kabinet-file-registered", "Bakı, Nümunə küçəsi 1"); await press("kabinet-file-same"); await next()
    expect((await wait("kabinet-file-address")).textContent).toContain(f.problems.REQUIRED); await fill("kabinet-file-living", "Bakı, Sınaq küçəsi 2"); await next()
    await wait("kabinet-file-emergency"); await chip("kabinet-file-relation", w.who.mother); await fill("kabinet-file-name", "Rəna"); await fill("kabinet-file-phone", "050"); await press("kabinet-file-later")
    // Half of an answer is not kept, the whole ones are.
    await wait("kabinet-today-file"); expect(at("kabinet-today-file")!.textContent).toContain("1 / 6"); expect(at("kabinet-today-file")!.textContent).toContain(w.continue)
    await press("kabinet-today-file"); await wait("kabinet-file-emergency"); expect(at("kabinet-file-emergency")!.textContent).toContain("2 / 6")
    await chip("kabinet-file-relation", w.who.other); await fill("kabinet-file-relation", "xala")
    await fill("kabinet-file-name", "Rəna"); await fill("kabinet-file-phone", "+994 50 000 00 91"); await next()
    await wait("kabinet-file-family"); await next(); expect((await wait("kabinet-file-family")).textContent).toContain(f.problems.CHOOSE)
    await chip("kabinet-file-maritalStatus", az.personnelDossier.marital.married); await press("kabinet-file-add-child"); await fill("kabinet-file-child-0", "Ayan"); await next(); expect((await wait("kabinet-file-family")).textContent).toContain(f.problems.REQUIRED)
    await fill("kabinet-file-born-0-day", "9"); await fill("kabinet-file-born-0-month", "03"); await fill("kabinet-file-born-0-year", "2019"); await next()
    await wait("kabinet-file-education"); await chip("kabinet-file-level", az.personnelDossier.educationLevels.bachelor); await fill("kabinet-file-institution", "Nümunə Universiteti"); await next()
    await wait("kabinet-file-military"); await chip("kabinet-file-status", az.personnelDossier.military.not_liable); expect(at("kabinet-file-ticketNumber")).toBeNull(); await next()
    await wait("kabinet-file-account"); await fill("kabinet-file-iban", "AZ21 NABZ 0000 0000 1370 1000 1945"); await next(); expect((await wait("kabinet-file-account")).textContent).toContain(f.problems.IBAN_INVALID)
    await fill("kabinet-file-iban", "AZ21 NABZ 0000 0000 1370 1000 1944"); await next(); await wait("kabinet-file-summary")
    expect(asked!.answers).toMatchObject({ address: { registered: "Bakı, Nümunə küçəsi 1", same: false, living: "Bakı, Sınaq küçəsi 2" }, emergency: { name: "Rəna", relation: "xala" }, family: { maritalStatus: "married", children: [{ name: "Ayan", birthDate: "2019-03-09" }] }, military: { status: "not_liable" }, account: { iban: "AZ21NABZ00000000137010001944" } })
  })

  it("shows only what HR sent back, with the reason in HR's words", async () => {
    ask(["address"], { questions: ["address"], answers: { address: { registered: "Bakı", same: true, living: null } }, returned: { address: { reason: "other", note: "Mənzilin nömrəsi yoxdur" } } })
    await open()
    expect((await wait("kabinet-today-file")).textContent).toContain("Bir cavabı düzəltmək lazımdır"); await press("kabinet-today-file")
    expect((await wait("kabinet-file-why")).textContent).toBe("Kadrlar şöbəsi yazır: Mənzilin nömrəsi yoxdur")
    expect((at("kabinet-file-registered") as HTMLTextAreaElement).value).toBe("Bakı")
    await fill("kabinet-file-registered", "Bakı, Nümunə küçəsi 1, mənzil 4"); await next(); await press("kabinet-file-send"); await wait("kabinet-file-sent"); expect(asked!.sent).toBe(true)
  })

  it("reports a change from «Mənim məlumatlarım», and takes it back", async () => {
    await open(); await press("kabinet-tile-me")
    const mine = await wait("kabinet-my-data")
    // Every heading is words: three of them showed the names of missing keys (found 2026-12-29).
    for (const heading of mine.querySelectorAll("h4")) expect(heading.textContent).not.toMatch(/personnelDossier|kabinet\./)
    expect(at("kabinet-file-changes")!.textContent).toContain(w.changedTitle)
    await press("kabinet-file-change-account"); await wait("kabinet-file-account"); expect(sentBodies.at(-1)!.body).toEqual({ action: "change", topic: "account" })
    await fill("kabinet-file-iban", "AZ21 NABZ 0000 0000 1370 1000 1944"); await next(); await wait("kabinet-file-summary"); await press("kabinet-file-withdraw"); await wait("kabinet-tile-me"); expect(asked).toBeNull()
  })
})
