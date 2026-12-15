// @vitest-environment jsdom
/**
 * The planogram screens as people press them: what is laid out is saved in
 * order and never lost to a refused name, a shelf that is full says so, and a
 * look at a photo sends exactly what was marked.
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import az from "../../messages/az.json"
import { PlanogramEditor } from "@/components/mtm/planogram/planogram-editor"
import { CheckView } from "@/components/mtm/planogram/check-view"

vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn() }
  return { useRouter: () => router }
})
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => createElement("a", { href, ...rest }, children) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))

type Sent = { method: string; path: string; body: Record<string, unknown> | null }
let host: HTMLDivElement
let root: Root
let sent: Sent[]
let answer: (request: Sent) => { status?: number; body: unknown }

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  sent = []
  host = document.body.appendChild(document.createElement("div"))
  root = createRoot(host)
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const request = { method: init.method ?? "GET", path: String(url).replace("/api/v1/mtm/planograms", ""), body: typeof init.body === "string" ? JSON.parse(init.body) : null }
    sent.push(request)
    const { status = 200, body } = answer(request)
    return new Response(JSON.stringify(body), { status })
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
async function show(element: React.ReactElement) {
  await act(async () => root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az as never, timeZone: "Asia/Baku", children: element })))
  await settle()
}
const button = (name: string) => {
  const found = [...host.querySelectorAll("button, [role=button]")].find((node) => (node.getAttribute("aria-label") ?? node.textContent ?? "").trim() === name)
  if (!found) throw new Error(`no button «${name}» in: ${host.textContent}`)
  return found
}
const press = async (name: string) => { await act(async () => { button(name).dispatchEvent(new MouseEvent("click", { bubbles: true })) }); await settle() }
const puts = () => sent.filter((request) => request.method === "PUT")

const pack = (id: string, name: string, widthMm: number) => ({ id, name, category: null, brand: null, isKey: false, barcode: null, widthMm, heightMm: 150, depthMm: 60, imageId: null, isSample: false, archivedAt: null })
const products = [pack("soap", "Sabun", 60), pack("cream", "Krem", 45)]
const planogram = { id: "p1", name: "Baxım", widthMm: 200, depthMm: 300, section: "Baxım şöbəsi", shelves: [{ heightMm: 200, items: [] }, { items: [] }], revision: 5, number: 0, publishedAt: null, isSample: false, changed: true, mayEdit: true, stores: 0 }

describe("the shelf editor", () => {
  beforeEach(() => {
    answer = (request) => {
      if (request.method === "GET") return { body: { data: { planogram, products } } }
      if (request.body?.name === "Dolu ad") return { status: 409, body: { code: "MTM_PLANOGRAM_NAME_TAKEN" } }
      return { body: { data: { revision: (request.body!.revision as number) + 1, changed: true, name: request.body!.name } } }
    }
  })

  it("saves a run of presses once, with the revision the server gave last", async () => {
    await show(createElement(PlanogramEditor, { id: "p1" }))
    await press("Rəfə qoy: Sabun")
    await press("Rəfə qoy: Sabun")
    expect(puts()).toHaveLength(0)
    await settle(800)
    expect(puts().map((request) => request.body)).toEqual([{ revision: 5, name: "Baxım", section: "Baxım şöbəsi", widthMm: 200, depthMm: 300, shelves: [{ heightMm: 200, items: [{ productId: "soap", facings: 2 }] }, { items: [] }] }])
    await press("Rəfə qoy: Krem")
    await settle(800)
    expect(puts()[1].body).toMatchObject({ revision: 6, shelves: [{ heightMm: 200, items: [{ productId: "soap", facings: 2 }, { productId: "cream", facings: 1 }] }, { items: [] }] })
  })

  it("says the size of every product in the list, before it stands on the shelf", async () => {
    await show(createElement(PlanogramEditor, { id: "p1" }))
    expect(button("Rəfə qoy: Sabun").textContent).toContain("6×15 sm")
    expect(button("Rəfə qoy: Krem").textContent).toContain("4,5×15 sm")
  })

  it("says how much does not fit and changes nothing", async () => {
    await show(createElement(PlanogramEditor, { id: "p1" }))
    for (let index = 0; index < 3; index += 1) await press("Rəfə qoy: Sabun")
    await settle(800)
    const before = puts().length
    await press("Artır")
    expect(host.querySelector("[role=alert]")?.textContent).toBe("Sığmır, 4 sm çatmır. Feysinqi azaldın və ya başqa rəf seçin.")
    await settle(800)
    expect(puts()).toHaveLength(before)
    await press("Geri qaytar")
    await settle(800)
    expect(puts().at(-1)!.body).toMatchObject({ shelves: [{ items: [{ productId: "soap", facings: 2 }] }, { items: [] }] })
  })

  it("refuses a shelf lower than what stands on it, and says how many packs fill it", async () => {
    await show(createElement(PlanogramEditor, { id: "p1" }))
    await press("Rəfə qoy: Sabun")
    await press("Rəfə qoy: Krem")
    // 30 cm of shelf, packs 6 cm deep: five behind each facing.
    expect(host.textContent).toContain("Dolu rəfdə5 ədəd")
    await press("Rəfin ölçüsünə qayıt")
    expect(host.textContent).toContain("Dolu rəfdə10 ədəd")
    const height = host.querySelector<HTMLInputElement>('[aria-label="Hündürlüyü: 1-ci rəf"]')!
    await act(async () => { height.focus(); height.value = "14"; height.blur() })
    expect(host.querySelector("[role=alert]")?.textContent).toContain("1 sm çatmır")
    expect(height.value).toBe("20")
    await act(async () => { height.focus(); height.value = "16,5"; height.blur() })
    await settle(800)
    expect(puts().at(-1)!.body).toMatchObject({ shelves: [{ heightMm: 165 }, { items: [] }] })
  })

  it("lays the shelf out by itself, as one step that can be taken back", async () => {
    await show(createElement(PlanogramEditor, { id: "p1" }))
    await press("Avtomatik düz")
    await act(async () => { [...document.querySelectorAll("button")].find((node) => node.textContent === "Belə düz")!.click() })
    await settle(800)
    const shelves = puts().at(-1)!.body!.shelves as { heightMm?: number; items: { productId: string; facings: number }[] }[]
    expect(shelves[0].heightMm).toBe(200)
    expect(shelves.map((shelf) => shelf.items.reduce((sum, item) => sum + item.facings, 0)).every((count) => count >= 3)).toBe(true)
    await press("Geri qaytar")
    await settle(800)
    expect(puts().at(-1)!.body).toMatchObject({ shelves: [{ items: [] }, { items: [] }] })
  })

  it("keeps the shelf when the new name is taken", async () => {
    await show(createElement(PlanogramEditor, { id: "p1" }))
    const input = host.querySelector<HTMLInputElement>("#planogram-title")!
    await act(async () => { input.focus(); input.value = "Dolu ad"; input.blur() })
    await press("Rəfə qoy: Krem")
    await settle(800)
    await settle()
    expect(puts().at(-1)!.body).toMatchObject({ name: "Baxım", shelves: [{ items: [{ productId: "cream", facings: 1 }] }, { items: [] }] })
    expect(host.querySelector("h1")?.textContent).toBe("Baxım")
  })

  it("saves what was just laid out when the page is left", async () => {
    await show(createElement(PlanogramEditor, { id: "p1" }))
    await press("Rəfə qoy: Krem")
    await act(async () => root.render(null))
    await settle()
    expect(puts()).toHaveLength(1)
  })
})

describe("a look at a photo", () => {
  const place = (id: string, name: string, facings: number) => ({ productId: id, name, barcode: null, imageId: null, widthMm: 60, heightMm: 150, facings })
  const waiting = { planogramId: "p1", planogramName: "Baxım", customerId: "s1", customerName: "Günəş", agentName: "Elvin", photoId: "ph2", photoUrl: "/uploads/mtm-photos/a.jpg", photoAt: "2026-12-13T08:00:00Z" }
  const item = {
    ...waiting, visitId: "v1", lines: [], previous: null, photos: [{ id: "ph2", url: waiting.photoUrl, createdAt: waiting.photoAt }, { id: "ph1", url: waiting.photoUrl, createdAt: waiting.photoAt }],
    version: { id: "ver1", number: 1, name: "Baxım", widthMm: 400, shelves: [{ items: [place("soap", "Sabun", 3), place("cream", "Krem", 1)] }] },
  }
  let queue = [waiting]
  beforeEach(() => {
    queue = [waiting]
    answer = (request) => request.path === "/checks" && request.method === "GET" ? { body: { data: { queue } } }
      : request.method === "POST" ? { status: 201, body: { data: { id: "c1", percent: 50, taskId: "t1" } } } : { body: { data: item } }
  })

  it("sends the marks as they were put, and asks for a word before a fix without any", async () => {
    const checked = vi.fn()
    await show(createElement(CheckView, { planogramId: null, customerId: null, onResults: () => {}, onChecked: checked }))
    await press("Düzəliş istə")
    await press("Göndər")
    expect(sent.some((request) => request.method === "POST")).toBe(false)
    expect(host.textContent).toContain("Səbəb seçin və ya bir neçə söz yazın.")

    await press("Sabun, 3 feysinq")
    await press("Azdır")
    await press("Azalt")
    await press("Krem, 1 feysinq")
    // One pack cannot be «too few»: it is there or it is not.
    expect([...host.querySelectorAll("aside button")].map((node) => node.textContent)).not.toContain("Azdır")
    await press("Yoxdur")
    expect(host.textContent).toContain("25 %")
    await press("Rəf payını say")
    const rival = host.querySelector<HTMLInputElement>('input[aria-label="Rəqiblərin feysinqləri"]')!
    await act(async () => { rival.focus(); rival.value = "3"; rival.blur() })
    expect(host.textContent).toContain("Rəf payı25 %")
    await press("Göndər")
    const body = sent.find((request) => request.method === "POST")!.body!
    expect(body).toMatchObject({ action: "FIX", share: { rival: 3, extraOwn: 0 }, newestPhotoId: "ph2", photoId: "ph2", versionId: "ver1", marks: { "0:0": { type: "FEW", present: 1 }, "0:1": { type: "MISSING", present: 0 } } })
    expect(checked).toHaveBeenCalledOnce()
    expect(host.textContent).toContain("Bütün fotolar yoxlanıb")
  })
})
