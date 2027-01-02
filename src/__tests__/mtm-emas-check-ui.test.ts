// @vitest-environment jsdom
/**
 * «ƏMAS-dan gətir» on the screen (mock docs/mockups/personnel-emas-import, owner 2027-01-02): the real page in jsdom, in
 * Azerbaijani, the route behind `fetch`. People and numbers are invented.
 *
 *  - Another file is refused in words; the last comparison is named.
 *  - Nothing is written until the press; what has no answer is not sent, somebody unticked is not added.
 *  - «Who is it» asks the server again; the rest stay on the screen. One answer can go for all like it.
 *  - What was not written is named with its reason, and what was can be taken back.
 */
import { readFileSync } from "node:fs"
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MtmAttendanceEmas } from "@/components/mtm/attendance-emas"
import type { EmasApplyItem, EmasLastCheck, EmasPreview } from "@/lib/mtm/emas-check-store"
import { EMAS_PREVIEW } from "./fixtures/emas-screen"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8")), w = az.personnelEmas
let preview: EmasPreview, kept: EmasLastCheck | null, calls: Array<Record<string, string>>, status: number, container: HTMLDivElement, root: Root
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`), all = (id: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)]
const settle = () => act(async () => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve(); await new Promise((done) => setTimeout(done, 0)) })
const press = async (target: string | HTMLElement) => { const element = typeof target === "string" ? at(target) : target; expect(element, String(target)).not.toBeNull(); await act(async () => { element!.click() }); await settle() }
const type = async (element: HTMLInputElement, value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })) }) }
const pick = async (name = "emas.xlsx") => { const input = at("emas-file") as HTMLInputElement; Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], name)] }); Object.defineProperty(input, "value", { configurable: true, writable: true, value: "" }); await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) }); await settle() }
const sent = () => calls.filter((one) => one.action === "apply").flatMap((one) => JSON.parse(one.items) as EmasApplyItem[])
async function serve(_url: RequestInfo | URL, init?: RequestInit) {
  const say = (data: unknown, code = 200) => new Response(JSON.stringify({ success: code < 400, data }), { status: code })
  if (!init?.body) return say(kept)
  const form = Object.fromEntries([...(init.body as FormData).entries()].map(([key, value]) => [key, typeof value === "string" ? value : value.name])); calls.push(form)
  if (form.action === "undo") { kept = { ...kept!, undone: true, undoUntil: null }; return say({ restored: 2, kept: 1 }) }
  if (form.action === "preview") {
    if (status >= 400) return say(null, status)
    const next = structuredClone(preview), link = JSON.parse(form.links)["6"] as string | undefined, who = next.cases.find((one) => one.id === "r6")
    if (link && who) Object.assign(who, { questions: [], group: link === "new" ? "new" : "same", agentId: link === "new" ? null : link })
    return say(next)
  }
  const items = JSON.parse(form.items) as EmasApplyItem[]
  kept = { id: form.check, at: "2027-01-02T10:00:00Z", by: "Nigar", undone: false, undoUntil: "2027-01-02T10:10:00Z", written: [{ kind: "pay", agentId: "card-r7", name: "Tural Örnəkli", value: 120_000, was: 100_000, from: "2026-12-01" }], todo: [{ where: "emas", kind: "left", agentId: "card-r5", name: "Rauf Sınaqlı", value: null }] }
  return say({ results: items.map((one) => (one.id === "r3" ? { id: one.id, outcome: "FAILED", code: "MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN" } : { id: one.id, outcome: "WRITTEN" })) })
}
beforeEach(async () => {
  preview = structuredClone(EMAS_PREVIEW); kept = null; calls = []; status = 200
  Element.prototype.scrollIntoView = vi.fn(); vi.stubGlobal("fetch", vi.fn(serve))
  container = document.createElement("div"); document.body.append(container); root = createRoot(container)
})
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals() })
const open = async () => { await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", timeZone: "Asia/Baku", messages: az } as never, createElement(MtmAttendanceEmas)))); await settle() }

describe("«ƏMAS-dan gətir»", () => {
  it("names the last comparison and refuses another file in words", async () => {
    kept = { id: "x", at: "2026-12-02T10:00:00Z", by: "Nigar", written: [], todo: [], undone: false, undoUntil: null }
    await open(); expect(at("emas-last")!.textContent).toBe("Son müqayisə: 02.12.2026, Nigar")
    await pick("emas.xls"); expect(at("emas-failed")!.textContent).toBe(w.failed.notXlsx); expect(calls).toEqual([])
    preview = { ...preview, error: "NOT_EMAS", cases: [] }; await pick(); expect(at("emas-failed")!.textContent).toBe(w.failed.NOT_EMAS); expect(at("emas-headline")).toBeNull()
    status = 500; await pick(); expect(at("emas-failed")!.textContent).toBe(w.failed.readFailed)
  })

  it("says what matches, offers the new people and warns about half a register", async () => {
    preview.notes.partial = true; preview.seesPay = false; preview.absent = ["payCents"]
    await open(); await pick()
    expect(at("emas-headline")!.textContent).toBe("6 nəfər eynidir, 6 nəfərə baxmaq lazımdır"); expect(at("emas-ask")!.textContent).toContain("7")
    expect([...at("emas-notes")!.children].map((one) => one.textContent)).toEqual([w.notes.partial, w.notes.payHidden, "Faylda bu sütunlar yoxdur, müqayisə edilmədi: əmək haqqı.", "FİN-i olmayan və ya səhv yazılan sətirlər oxunmadı: 1. Əcnəbiləri əl ilə əlavə edin."])
    expect(all("emas-person").map((one) => [one.querySelector("b")!.textContent, one.querySelector<HTMLInputElement>("input[type=checkbox]")!.checked])).toEqual([["Səbuhi Yeniyev", true], ["Kamran Adaşlı", false]])
    expect(all("emas-person")[1].textContent).toContain(w.fresh.namesake)
  })

  it("asks one at a time and writes only what was answered", async () => {
    await open(); await pick(); await type(all("emas-person")[0].querySelector<HTMLInputElement>("input[type=tel]")!, "+994501112233")
    await press("emas-next"); expect(at("emas-question")!.dataset.kind).toBe("left"); await press("emas-answer-us"); await press("emas-question-next")
    expect(at("emas-question")!.dataset.kind).toBe("missing"); await press("emas-question-next") // «later»
    // Who it is, only the server can settle; the question stays to be changed.
    expect(at("emas-question")!.dataset.kind).toBe("who"); await press("emas-answer-lale")
    expect(calls.at(-1)).toMatchObject({ action: "preview", links: '{"6":"lale"}' }); expect(at("emas-question")!.dataset.kind).toBe("who"); expect(at("emas-answer-lale")!.getAttribute("aria-pressed")).toBe("true")
    await press("emas-question-next"); await press("emas-answer-emas"); await type(container.querySelector<HTMLInputElement>("#emas-from")!, "2026-12-01"); await press("emas-to-result")
    expect(at("emas-here")!.textContent).toContain("Əmək haqqı 1 000 ₼ → 1 200 ₼, 01.12.2026-dən"); expect(at("emas-there")!.textContent).toContain("Rauf SınaqlıƏMAS-da xitam əmrini imzalayın")
    expect(container.textContent).toContain("4 sual cavabsızdır. Cavabı olmayan dəyişmir."); expect(calls.some((one) => one.action === "apply")).toBe(false)

    await press("emas-write")
    expect(sent().map(({ id, answers, payFrom, phone }) => ({ id, answers, payFrom, phone }))).toEqual([{ id: "r2", answers: {} }, { id: "r3", phone: "+994501112233" }, { id: "r5", answers: { left: "us" } }, { id: "r7", answers: { pay: "emas" }, payFrom: "2026-12-01" }])
    expect(at("emas-missed")!.textContent).toBe(`Yazılmadı: 1Səbuhi Yeniyev: ${w.why.MTM_ATTENDANCE_EMPLOYEE_PHONE_TAKEN}`)
    expect(at("emas-there")!.querySelector("a")!.getAttribute("href")).toContain("file=todo&check=")
    await press("emas-undo"); expect(at("emas-done")!.textContent).toContain("Qaytarıldı: 2. Sonradan dəyişdiyi üçün qalanlar: 1."); expect(at("emas-undo")).toBeNull()
  })

  it("gives one answer to all like it, and writes a big company in parts", async () => {
    preview.cases = Array.from({ length: 45 }, (_, i) => ({ ...structuredClone(EMAS_PREVIEW.cases.find((one) => one.id === "r5")!), id: `r${100 + i}`, row: 100 + i, agentId: `c${i}`, name: `Ad${i} Soyad` }))
    await open(); await pick(); await press("emas-next"); await press("emas-answer-us"); expect(at("emas-answer-all")!.textContent).toBe("Qalan 44 belə suala da eyni cavabı ver")
    await press("emas-answer-all"); expect(at("emas-question-next")).toBeNull(); await press("emas-to-result"); await press("emas-write")
    const parts = calls.filter((one) => one.action === "apply"); expect(parts.map((one) => JSON.parse(one.items).length)).toEqual([20, 20, 5]); expect(new Set(parts.map((one) => one.check)).size).toBe(1)
  })
})
