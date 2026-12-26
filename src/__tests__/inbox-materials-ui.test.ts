// @vitest-environment jsdom

/**
 * «Materiallar» (components/inbox/materials) on real React in jsdom with the real Azerbaijani texts. Only `fetch` is
 * stood in — by a server that keeps the library. What a person reads, what each press sends, where a refusal is
 * said, and that nothing typed is lost without a question. Pictures, PDF covers and video frames need a browser and
 * are not drawn here.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import type { MaterialView } from "@/lib/inbox/materials/store"

vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { MaterialsLibrary } from "@/components/inbox/materials/materials-library"

const MB = 1024 * 1024
const material = (id: string, over: Partial<MaterialView>): MaterialView => ({
  id, kind: "document", name: id, whenToSend: "soruşulanda", language: "any", fileUrl: `/uploads/inbox/o/${id}.pdf`, thumbUrl: null, originalName: `${id}.pdf`,
  mimeType: "application/pdf", sizeBytes: MB, videoCodec: null, linkUrl: null, createdAt: "2026-12-20T10:00:00Z" as never, sent: { customers: 0, staff: 0, rule: 0, ai: 0 }, rules: [], ...over,
})
const PLAN = material("plan", { kind: "image", name: "3 otaqlı mənzilin planı", whenToSend: "3 otaqlı mənzil soruşulanda", mimeType: "image/jpeg", fileUrl: "/uploads/inbox/o/plan.jpg", sent: { customers: 31, rule: 19, staff: 12, ai: 0 }, rules: ["Plan"] })
const CATALOGUE = material("katalog", { name: "Layihənin kataloqu", whenToSend: "Kataloq istəyəndə", sizeBytes: 38 * MB })

let container: HTMLDivElement
let root: Root
let library: MaterialView[]
let mayEdit: boolean
let refuse: { status: number; body: unknown } | null
let calls: Array<{ method: string; path: string; body: unknown }>

const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } })
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
const byTest = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-testid="materials-grid"] [data-material="${id}"]`)!
const button = (text: string, inside: ParentNode = document) => [...inside.querySelectorAll("button")].find((node) => node.textContent?.trim() === text)!
const click = async (node: Element | null) => { expect(node).toBeTruthy(); await act(async () => { node!.dispatchEvent(new MouseEvent("click", { bubbles: true })) }); await settle() }
const type = async (selector: string, value: string) => {
  const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
  })
}
const choose = async (file: File) => {
  const input = byTest("material-file") as HTMLInputElement
  Object.defineProperty(input, "files", { configurable: true, value: [file] })
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })) })
  await settle()
}
const panel = () => byTest("material-panel")

async function render() {
  await act(async () => { root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, timeZone: "Asia/Baku" } as never, createElement(MaterialsLibrary))) })
  await settle()
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.history.replaceState(null, "", "/inbox/materials")
  document.body.innerHTML = '<div id="shell"><div id="page"></div><div id="dashboard-side-panel"></div></div>'
  container = document.getElementById("page") as HTMLDivElement
  root = createRoot(container)
  library = [PLAN, CATALOGUE]
  mayEdit = true
  refuse = null
  calls = []
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost"), method = init?.method ?? "GET"
    if (method === "GET") return json(200, { data: { materials: library, mayEdit } })
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
    calls.push({ method, path: url.pathname, body })
    if (refuse) return json(refuse.status, refuse.body)
    if (url.pathname.endsWith("/upload/parts")) return json(201, { success: true, data: { url: `/uploads/inbox/o/${url.searchParams.get("name")}` } })
    const id = url.pathname.split("/").at(-1)!
    if (method === "DELETE") { library = library.filter((row) => row.id !== id); return json(200, { data: { id } }) }
    const row = method === "POST" ? material("yeni", body) : { ...library.find((one) => one.id === id)!, ...body }
    library = method === "POST" ? [row, ...library] : library.map((one) => (one.id === id ? row : one))
    return json(method === "POST" ? 201 : 200, { data: row })
  }))
})

afterEach(() => {
  act(() => root.unmount())
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

describe("the list", () => {
  it("says of each file where it does not go and whom it reached", async () => {
    await render()
    expect(tile("plan").textContent).toContain("Bütün kanallara gedir")
    expect(tile("plan").textContent).toContain("31 müştəriyə gedib")
    expect(tile("katalog").textContent).toContain("Instagram, Messenger: getmir")
    expect(tile("katalog").textContent).toContain("hələ göndərilməyib")
  })

  it("is searched by the name and by the phrase, without the letters' marks", async () => {
    await render()
    await type('input[aria-label="Ad və ya mövzu ilə axtar"]', "kataloq isteyende")
    expect(tile("katalog")).toBeTruthy()
    expect(tile("plan")).toBeFalsy()
    await type('input[aria-label="Ad və ya mövzu ilə axtar"]', "mebel")
    expect(document.body.textContent).toContain("Belə material yoxdur")
  })

  it("an empty library offers one button to an administrator and an explanation to the others", async () => {
    library = []
    await render()
    expect(byTest("materials-empty")!.textContent).toContain("Birinci materialı əlavə et")
    act(() => root.unmount())
    root = createRoot(container)
    mayEdit = false
    await render()
    expect(byTest("materials-empty")!.textContent).toContain("Materialları administrator əlavə edir")
    expect(byTest("material-new")).toBeNull()
  })
})

describe("one material", () => {
  it("opens beside the list, is named by the address, and says why a channel refuses it", async () => {
    await render()
    await click(tile("katalog"))
    expect(window.location.search).toBe("?material=katalog")
    expect(byTest("material-channels")!.textContent).toContain("Instagramgetmir: hədd 25 MB, fayl 38 MB")
    expect(byTest("material-use")!.textContent).toBe("Son 30 gündə heç kimə göndərilməyib.")
    await click(tile("plan"))
    expect(byTest("material-use")!.textContent).toBe("Son 30 gündə 31 müştəriyə gedib: avtomatik cavab 19, əməkdaş 12, AI 0.")
    expect(panel()!.textContent).toContain("Bu faylı göndərən qaydalar: «Plan»")
  })

  it("is only read by an employee", async () => {
    mayEdit = false
    await render()
    await click(tile("plan"))
    expect(panel()!.textContent).toContain("3 otaqlı mənzil soruşulanda")
    expect(panel()!.querySelector("input:not([type=file]), textarea")).toBeNull()
    expect([byTest("material-save"), byTest("material-delete"), byTest("material-replace"), byTest("material-new")]).toEqual([null, null, null, null])
  })

  it("saves the words that were changed and nothing about the file", async () => {
    await render()
    await click(tile("katalog"))
    expect((byTest("material-save") as HTMLButtonElement).disabled).toBe(true)
    await type("#material-name", "Kataloq 2027")
    await click(button("RU", panel()!))
    await click(byTest("material-save"))
    expect(calls).toEqual([{ method: "PATCH", path: "/api/v1/inbox/materials/katalog", body: { name: "Kataloq 2027", whenToSend: "Kataloq istəyəndə", language: "ru" } }])
    expect(panel()!.textContent).toContain("Saxlanıldı")
    expect(tile("katalog").textContent).toContain("Kataloq 2027")
  })

  it("asks before what was typed is lost", async () => {
    await render()
    await click(tile("katalog"))
    await type("#material-name", "Yarımçıq ad")
    await click(tile("plan"))
    expect(document.body.textContent).toContain("Dəyişiklik saxlanmayıb")
    expect((document.querySelector("#material-name") as HTMLInputElement).value).toBe("Yarımçıq ad")
    await click(button("Saxlamadan bağla"))
    expect((document.querySelector("#material-name") as HTMLInputElement).value).toBe("3 otaqlı mənzilin planı")
    expect(calls).toEqual([])
  })

  it("names the rules that will stop sending it before it is deleted", async () => {
    await render()
    await click(tile("plan"))
    await click(byTest("material-delete"))
    const question = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].at(-1)!
    expect(question.textContent).toContain("Bu qaydalar daha onu göndərməyəcək: «Plan»")
    await click(button("Sil", question))
    expect(calls).toEqual([{ method: "DELETE", path: "/api/v1/inbox/materials/plan", body: null }])
    expect(tile("plan")).toBeFalsy()
    expect(panel()).toBeNull()
  })
})

describe("a new material", () => {
  it("a link: refused until it is https, then named and saved", async () => {
    await render()
    await click(byTest("material-new"))
    await type("#material-link", "youtube.com/tur")
    await click(button("Linki götür"))
    expect(byTest("field-problem")!.textContent).toBe("Link https:// ilə başlamalıdır.")
    await type("#material-link", "https://youtube.com/tur")
    await click(button("Linki götür"))
    await click(byTest("material-save"))
    expect([...document.querySelectorAll('[data-testid="field-problem"]')].map((node) => node.textContent)).toEqual(["Ad yazın.", "Bir cümlə yazın: müştəri nə soruşanda bu fayl lazımdır?"])
    await type("#material-name", "3D tur")
    await type("#material-when", "Mənzili görmək istəyəndə")
    await click(byTest("material-save"))
    expect(calls).toEqual([{ method: "POST", path: "/api/v1/inbox/materials", body: { name: "3D tur", whenToSend: "Mənzili görmək istəyəndə", language: "any", linkUrl: "https://youtube.com/tur" } }])
    expect(tile("yeni")).toBeTruthy()
  })

  it("a file: what cannot be sent is said at once, the rest is uploaded only with «Yadda saxla»", async () => {
    await render()
    await click(byTest("material-new"))
    await choose(new File(["MZ"], "proqram.exe"))
    expect(byTest("field-problem")!.textContent).toContain("Bu faylı müştəriyə göndərmək olmaz")
    const heavy = new File(["x"], "film.mp4", { type: "video/mp4" })
    Object.defineProperty(heavy, "size", { value: 63 * MB })
    await choose(heavy)
    expect(byTest("field-problem")!.textContent).toContain("Fayl 63 MB-dır, hədd 50 MB")

    await choose(new File(["PK\u0003\u0004"], "kredit_sertleri.xlsx"))
    expect((document.querySelector("#material-name") as HTMLInputElement).value).toBe("Kredit sertleri")
    expect(byTest("material-channels")!.textContent).toContain("Instagramgetmir: sənədlərdən yalnız PDF")
    expect(calls).toEqual([])
    await type("#material-when", "Kredit soruşulanda")
    await click(byTest("material-save"))
    expect(calls.map((call) => call.path)).toEqual(["/api/v1/inbox/upload/parts", "/api/v1/inbox/materials"])
    expect(calls[1].body).toEqual({ name: "Kredit sertleri", whenToSend: "Kredit soruşulanda", language: "any", fileUrl: "/uploads/inbox/o/kredit_sertleri.xlsx", thumbUrl: null, originalName: "kredit_sertleri.xlsx" })
  })

  it("a refusal of the server is said at its field, and what was typed stays", async () => {
    await render()
    await click(byTest("material-new"))
    await type("#material-link", "https://youtube.com/tur")
    await click(button("Linki götür"))
    await type("#material-name", "3D tur")
    await type("#material-when", "Mənzili görmək istəyəndə")
    refuse = { status: 400, body: { error: "Invalid material", code: "INVALID", field: "limit", problem: "many" } }
    await click(byTest("material-save"))
    expect(byTest("field-problem")!.textContent).toBe("Ən çox 200 material saxlamaq olar. Lazım olmayanı silin.")
    expect((document.querySelector("#material-name") as HTMLInputElement).value).toBe("3D tur")
  })
})
