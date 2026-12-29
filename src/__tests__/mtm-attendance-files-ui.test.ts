// @vitest-environment jsdom
/**
 * Personnel → «Əməkdaşlar» → «Şəxsi işlər» on the screen (mock docs/mockups/personnel-self-file, owner 2026-12-29): the real
 * page in jsdom, in Azerbaijani, HR's routes behind `fetch`.
 *
 *  - It says who lacks what and offers to ask those who can answer; who has no number is named, not asked.
 *  - What is asked starts from what is missing; whoever has no app gets a ready message in HR's own WhatsApp.
 *  - The answers stand beside the photograph; what is wrong goes back with a reason, the old value is crossed out.
 *  - Somebody else's change under HR's hands is shown again; a card of HR's own and an account they may not see are not let in.
 *
 * People and numbers are invented.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FilePerson, FileRequestDetail, FileRequestRow, FileRequestsPage } from "@/lib/mtm/file-requests-store"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const nav = vi.hoisted(() => ({ search: "tab=files", listeners: new Set<() => void>() }))
vi.mock("next/navigation", async (original) => {
  const { useSyncExternalStore, useMemo } = await import("react")
  return { ...(await original<typeof import("next/navigation")>()), usePathname: () => "/mtm/attendance/people", useSearchParams: () => { const now = useSyncExternalStore((tell) => { nav.listeners.add(tell); return () => nav.listeners.delete(tell) }, () => nav.search); return useMemo(() => new URLSearchParams(now), [now]) } }
})
const { MtmAttendanceFiles } = await import("@/components/mtm/attendance-file-requests")
const az = JSON.parse(readFileSync("messages/az.json", "utf8")), w = az.personnelFiles, f = az.fileQuestions, API = "/api/v1/mtm/attendance/file-requests"

const person = (id: string, name: string, over: Partial<FilePerson> = {}): FilePerson => ({ id, name, position: null, unit: "Satış", missing: ["document", "emergency"], incomplete: true, reach: "time", phone: "+994500000001", own: false, requestId: null, ...over })
const row = (id: string, who: FilePerson, over: Partial<FileRequestRow> = {}): FileRequestRow => ({ id, employee: { id: who.id, name: who.name, position: null }, origin: "hr", state: "asked", questions: ["photos", "name", "numbers", "account"], answered: 2, askedAt: "2026-12-28T08:00:00Z", sentAt: null, dueOn: "2027-01-05", opened: true, reminded: false, reach: "time", own: false, ...over })
const LEYLA = person("leyla", "Leyla Əliyeva"), MURAD = person("murad", "Murad Quliyev", { reach: "link", phone: "+994500000002", missing: ["account"] }), NIGAR = person("nigar", "Nigar Məmmədova", { reach: "none", phone: null }), ORXAN = person("orxan", "Orxan Kərimov", { requestId: "r-orxan" }), ZAUR = person("zaur", "Zaur Nəbiyev", { missing: [] })
let page: FileRequestsPage, detail: FileRequestDetail, decided: number, calls: Array<{ method: string; path: string; body: unknown }>
const answer = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => new Response(JSON.stringify({ success: status < 400, data, ...extra }), { status })
async function serve(input: RequestInfo | URL, init?: RequestInit) {
  const path = String(input).replace(API, ""), method = init?.method ?? "GET", body = init?.body ? JSON.parse(String(init.body)) : undefined
  if (method !== "GET") calls.push({ method, path, body })
  if (path === "" && method === "GET") return answer(page)
  if (path === "") return answer({ asked: (body.agentIds as string[]).map((id) => page.people.find((one) => one.id === id)!).map(({ id, name, phone, reach }) => ({ id, name, phone, reach })), skipped: [] }, 201)
  if (method === "GET") return answer(detail)
  if (method === "POST" && !path.endsWith("/remind")) { decided += 1; if (decided === 1 && detail.sentAt === "2026-12-29T07:00:00.000Z") { detail = { ...detail, sentAt: "2026-12-29T08:00:00.000Z" }; return answer(undefined, 409, { code: "MTM_ATTENDANCE_FILE_REQUEST_CHANGED" }) } return answer({ accepted: 1, returned: 1 }) }
  return answer({ id: "x" })
}
const DETAIL: FileRequestDetail = {
  id: "r-leyla", employee: { id: "leyla", name: "Leyla Əliyeva", position: null, phone: "+994500000001" }, origin: "hr", state: "sent", askedAt: "2026-12-28T08:00:00Z", sentAt: "2026-12-29T09:00:00.000Z", own: false, needsPay: false, photos: [{ side: "front", mime: "image/jpeg" }, { side: "back", mime: "image/jpeg" }],
  answers: [
    { question: "photos", lines: [{ field: "docKind", value: "id_card", as: "docKind" }], before: [], changes: true },
    { question: "numbers", lines: [{ field: "fin", value: "7TEST4P" }, { field: "docNumber", value: "AA0000001" }, { field: "docExpiresOn", value: "2031-08-14", as: "day" }], before: [], changes: true },
    { question: "address", lines: [{ field: "registeredAddress", value: "Sumqayıt, Yeni küçə 5" }, { field: "sameAddress", value: "" }], before: [{ field: "registeredAddress", value: "Bakı, Nümunə küçəsi 1" }], changes: true },
    { question: "account", lines: [{ field: "iban", value: "AZ21 NABZ 0000 0000 1370 1000 1944" }], before: [], changes: true },
  ],
}

let container: HTMLDivElement, root: Root
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`), all = (id: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const settle = () => act(async () => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); await new Promise((done) => setTimeout(done, 0)) })
const press = async (target: string | HTMLElement) => { const element = typeof target === "string" ? at(target) : target; expect(element, String(target)).not.toBeNull(); await act(async () => { element!.click() }); await settle() }
const type = async (id: string, value: string) => { await act(async () => { const element = at(id) as HTMLInputElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })) }) }
async function open(search = "tab=files") {
  nav.search = search
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az } as never, createElement(MtmAttendanceFiles)))); await settle()
}
beforeEach(() => {
  page = { today: "2026-12-29", seesPay: true, companySlug: "numune", people: [LEYLA, MURAD, NIGAR, ORXAN, ZAUR], requests: [row("r-orxan", ORXAN)], expiring: [{ id: "zaur", name: "Zaur Nəbiyev", dueOn: "2027-01-19" }] }
  detail = structuredClone(DETAIL); decided = 0; calls = []
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal("fetch", vi.fn(serve))
  vi.spyOn(window.history, "pushState").mockImplementation((_state, _title, url) => { nav.search = String(url).split("?")[1] ?? ""; for (const tell of nav.listeners) tell() })
  container = document.createElement("div"); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe("«Şəxsi işlər»: who lacks what", () => {
  it("says it in a sentence, names what is missing and does not offer to ask somebody without a number", async () => {
    await open()
    expect(at("files-title")!.textContent).toBe("4 əməkdaşın şəxsi işində nəsə çatmır"); expect(at("files-ask-all")!.textContent).toBe("2 nəfərdən soruş")
    const list = at("files-not-asked")!; expect(list.textContent).toContain("Çatmır: vəsiqə, təcili əlaqə"); expect(list.textContent).toContain(w.noPhone); expect(list.textContent).not.toContain("Orxan"); expect(all("files-ask-one")).toHaveLength(2)
    expect(at("files-tile-expiring")!.textContent).toContain("Zaur Nəbiyev: vəsiqəsi 19 yanvar bitir")
    const waiting = at("files-waiting-row")!; expect(waiting.textContent).toContain("2 / 4 cavab"); expect(waiting.textContent).toContain("son gün 5 yanvar")
    await press("files-remind"); expect(calls).toEqual([{ method: "POST", path: "/r-orxan/remind", body: undefined }]); expect(at("files-said")!.textContent).toBe("Orxan Kərimov: xatırlatma göndərildi")
    // Stopping throws the answers away: it is asked first.
    await press("files-stop"); expect(calls).toHaveLength(1); expect(at("files-stop-ask")!.textContent).toContain("Yazdığı cavablar silinəcək"); await press("files-stop-yes"); expect(calls[1]).toMatchObject({ method: "DELETE", path: "/r-orxan" })
  })

  it("asks many for what each lacks, and gives a ready message for those without the app", async () => {
    await open(); await press("files-ask-all")
    expect(nav.search).toBe("tab=files&ask=all")
    const on = () => ["document", "address", "emergency", "family", "education", "account", "military"].filter((topic) => at(`files-topic-${topic}`)!.getAttribute("aria-pressed") === "true")
    expect(on()).toEqual(["document", "emergency", "account"]); expect(all("files-person").map((one) => one.textContent)).toEqual(["Leyla Əliyeva", "Murad Quliyev"]); expect(at("files-unreachable")!.textContent).toContain("Nigar Məmmədova")
    await press("files-people-all"); await press("files-send"); expect(at("files-people-problem")!.textContent).toContain(w.choosePeople); expect(calls).toEqual([])
    await press("files-people-all"); await press("files-topic-emergency"); await press("files-days-3"); await press("files-send")
    expect(calls).toEqual([{ method: "POST", path: "", body: { topics: ["document", "account"], agentIds: ["leyla", "murad"], days: 3, again: false } }])
    expect(at("files-sent-push")!.textContent).toBe("1 nəfərin telefonuna bildiriş getdi")
    const link = new URL((at("files-sent-whatsapp") as HTMLAnchorElement).href); expect(link.origin + link.pathname).toBe("https://wa.me/994500000002")
    expect(link.searchParams.get("text")).toContain("Salam, Murad!"); expect(link.searchParams.get("text")).toContain("/kabinet/numune?open=file"); expect(link.searchParams.get("text")).toContain(az.kabinet.signIn.forgot)
  })

  it("asks one person on purpose, even for what the file has already", async () => {
    await open(); await press("files-tile-expiring"); expect(nav.search).toBe("tab=files&ask=zaur&topic=document")
    expect(container.textContent).toContain("Zaur Nəbiyev: nəyi soruşaq?"); expect(at("files-topic-document")!.getAttribute("aria-pressed")).toBe("true"); expect(all("files-person")).toHaveLength(0)
    await press("files-days-none"); await press("files-send"); expect(calls[0].body).toEqual({ topics: ["document"], agentIds: ["zaur"], days: null, again: true })
  })

  it("hides the account from whoever does not see the payroll, and says when every file is full", async () => {
    page = { ...page, seesPay: false, people: [ZAUR], requests: [], expiring: [] }
    await open(); expect(at("files-title")!.textContent).toBe(w.titleFull); expect(at("files-ask-all")).toBeNull()
    await open("tab=files&ask=zaur"); expect(at("files-topic-account")).toBeNull(); expect(at("files-topic-address")).not.toBeNull()
  })
})

describe("«Şəxsi işlər»: the check", () => {
  it("puts the photograph beside the answers and sends back only what is wrong", async () => {
    page.requests = [row("r-leyla", LEYLA, { state: "sent", sentAt: "2026-12-29T09:00:00Z" })]
    await open(); expect(at("files-tile-check")!.textContent).toContain("Bir cavab yoxlama gözləyir"); await press("files-check-open"); expect(nav.search).toBe("tab=files&request=r-leyla")
    expect([...at("files-photos")!.querySelectorAll("img")].map((one) => new URL(one.src).pathname + new URL(one.src).search.split("&")[0])).toEqual([`${API}/r-leyla/photo?side=front`, `${API}/r-leyla/photo?side=back`])
    const address = at("files-answer-address")!; expect(address.querySelector('[data-testid="files-was"]')!.className).toContain("line-through"); expect(address.textContent).toContain("Bakı, Nümunə küçəsi 1"); expect(address.textContent).toContain(w.sameAddress)
    expect(at("files-answer-numbers")!.textContent).toContain("7TEST4P"); expect(at("files-answer-numbers")!.textContent).toContain("14 avqust 2031")
    // Before money goes to a new account, the person is asked by voice.
    expect(at("files-call")!.textContent).toContain("Leyla ilə danışın"); expect(at("files-call")!.querySelector("a")!.getAttribute("href")).toBe("tel:+994500000001")
    expect(at("files-decide")!.textContent).toBe(w.acceptAll)

    await press("files-wrong-photos"); expect(at("files-reason-blurred")!.getAttribute("aria-pressed")).toBe("true")
    await press("files-wrong-numbers"); expect(at("files-why-numbers")!.querySelector('[data-testid="files-reason-blurred"]'), "a number is not «blurred»").toBeNull()
    await press(at("files-why-numbers")!.querySelector<HTMLElement>('[data-testid="files-reason-other"]')!); expect(at("files-decide")!.textContent).toBe("Düz olanları yaz, 2 sualı geri qaytar")
    await press("files-decide"); expect(at("files-note-problem")!.textContent).toContain(w.noteNeeded); expect(calls).toEqual([])
    await type("files-note", " Son rəqəm görünmür "); await press("files-decide")
    expect(calls).toEqual([{ method: "POST", path: "/r-leyla", body: { sentAt: "2026-12-29T09:00:00.000Z", returned: [{ question: "photos", reason: "blurred", note: "" }, { question: "numbers", reason: "other", note: "Son rəqəm görünmür" }] } }])
    expect(nav.search).toBe("tab=files"); expect(at("files-said")!.textContent).toBe("Leyla Əliyeva: düz olanlar yazıldı, qalanı geri qayıtdı")
  })

  it("shows the answers again when the person changed them meanwhile", async () => {
    detail.sentAt = "2026-12-29T07:00:00.000Z"
    await open("tab=files&request=r-leyla"); await press("files-decide"); expect(at("files-check-said")!.textContent).toContain("bu vaxt cavabını dəyişib")
    await press("files-decide"); expect(calls.at(-1)!.body).toEqual({ sentAt: "2026-12-29T08:00:00.000Z", returned: [] }); expect(at("files-said")!.textContent).toBe("Leyla Əliyeva: şəxsi işə yazıldı")
  })

  it("lets nobody confirm their own answers or an account they do not see", async () => {
    detail.own = true; await open("tab=files&request=r-leyla"); expect(at("files-check-closed")!.textContent).toBe(w.ownCard); expect(at("files-decide")).toBeNull(); expect(at("files-right-photos")).toBeNull()
    detail = { ...structuredClone(DETAIL), needsPay: true }; detail.answers[3] = { question: "account", lines: [], before: [], changes: true }
    await open("tab=files"); await open("tab=files&request=r-leyla"); expect(at("files-check-closed")!.textContent).toBe(w.needsPay); expect(at("files-decide")).toBeNull(); expect(at("files-call")).toBeNull()
    expect(f.questions.account).toBeTruthy()
  })
})
