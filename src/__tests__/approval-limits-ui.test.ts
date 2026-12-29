// @vitest-environment jsdom

import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const who = vi.hoisted(() => ({ role: "admin" }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: who.role } } }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/procurement/settings" }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const messages = (await import("../../messages/az.json")).default
  return {
    ...actual,
    useLocale: () => "az",
    useTranslations: (namespace: string) => actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }),
  }
})

import { toast } from "sonner"
import ProcurementSettingsPage from "@/app/(dashboard)/procurement/settings/page"
import { typedSumOf } from "@/components/procurement/approval-limits/step-editor"

/**
 * «Təsdiq limitləri» (owner 2026-12-29: «этот раздел выглядит ужасным»; the mock-up — «Давай, строй»): the real page in jsdom
 * with the real Azerbaijani words; the server is `fetch`.
 */
const M = { role: "manager" }, F = { role: "finance" }, A = { role: "admin" }
const TWO = [{ minAmount: 0, maxAmount: 1000, approvers: [M] }, { minAmount: 1000, maxAmount: null, approvers: [M, A] }]
const PEOPLE = [{ id: "u1", name: "Leyla Quliyeva", role: "admin" }, { id: "u2", name: "Murad Əliyev", role: "manager" }, { id: "u3", name: "Səbinə Rzayeva", role: "manager" }, { id: "u4", name: "Kamran Məmmədov", role: "finance" }]
const HELD = { approvalRules: TWO as unknown[], currency: "AZN", people: PEOPLE, missing: [] as unknown[], recent: [120, 990, 1000, 6400, null] as Array<number | null> | null, tenderFrom: null as number | null, onlyApprovedSuppliers: false }

let container: HTMLDivElement
let root: Root
let saved: unknown[] = []
let refusal: { status: number; code: string } | null = null

const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim()
const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const press = async (el: HTMLElement | null | undefined, name = "") => { expect(el, name).toBeTruthy(); await act(async () => { el!.click() }); await tick() }
const named = (label: string, inside: ParentNode = container) => Array.from(inside.querySelectorAll<HTMLElement>("button")).find((one) => (one.getAttribute("aria-label") ?? words(one)) === label)
async function put(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await tick()
}
const border = async (value: string) => {
  const field = container.querySelector<HTMLInputElement>("#step-border")!
  await put(field, value)
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })) })
  await tick()
}
async function open(over: Partial<typeof HELD> = {}) {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      if (refusal) return { ok: false, status: refusal.status, json: async () => refusal }
      saved.push(JSON.parse(String(init.body)))
      return { ok: true, status: 200, json: async () => ({ data: {} }) }
    }
    return { ok: true, status: 200, json: async () => ({ data: { ...HELD, ...over } }) }
  }))
  await act(async () => { root.render(createElement(ProcurementSettingsPage)) })
  await tick()
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  who.role = "admin"; saved = []; refusal = null
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => { root.unmount() }); container.remove(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe("«Təsdiq limitləri»", () => {
  it("says the rule in one sentence and shows who the order of a sum goes through", async () => {
    await open()
    expect(words(at("limits-rule")!.querySelector("h2"))).toBe("1 000 ₼-dək rəhbər təsdiqləyir, ondan yuxarı rəhbər və administrator")
    expect(words(at("try-way"))).toContain("RəhbərMurad və ya Səbinə")
    expect(words(at("try-way"))).toContain("AdministratorLeyla")
    expect(words(at("way-goes"))).toContain("Təsdiqlənib")
    await press(named("300 ₼", at("limits-rule")!))
    expect(words(at("try-way"))).not.toContain("Administrator")
    // Moved by hand to the far end.
    await put(at("try-sum") as HTMLInputElement, "1000")
    expect(at("ruler-1")!.dataset.here).toBe("true")
    expect(words(at("try-way"))).toContain("Administrator")
    // An order whose rate nobody knows stands with the largest.
    expect(words(at("limit-count-0"))).toBe("2sifariş, 3 ayda")
    expect(words(at("limit-count-1"))).toBe("3sifariş, 3 ayda")
    expect(at("limits-unsaved")).toBeNull()
  })

  it("changes a step in place, shows it above at once and saves what is seen", async () => {
    await open()
    await press(at("limit-edit-1"))
    expect(words(at("border-says"))).toBe("Son 3 ayda bu məbləğdən böyük 3 sifariş olub.")
    await border("2 500")
    expect(words(at("limits-rule")!.querySelector("h2"))).toContain("2 500 ₼-dək rəhbər")
    await press(at("add-finance"))
    await press(named("Maliyyə: yuxarı", at("step-queue")!))
    await press(named("Rəhbər: çıxar", at("step-queue")!))
    expect(Array.from(at("step-queue")!.querySelectorAll("li b.block")).map(words)).toEqual(["Maliyyə", "Administrator"])
    await press(at("step-done"))
    expect(at("step-editor-1")).toBeNull()
    await press(at("limits-save"))
    expect(saved).toEqual([{ approvalRules: [{ minAmount: 0, maxAmount: 2500, approvers: [M] }, { minAmount: 2500, maxAmount: null, approvers: [F, A] }] }])
    expect(at("limits-unsaved")).toBeNull()
    expect(toast.success).toHaveBeenCalledWith("Qayda yadda saxlanıldı")
  })

  it("adds a step, does not take a border beyond its neighbour and puts everything back", async () => {
    await open()
    await press(at("limit-add"))
    expect(words(at("limit-step-2"))).toContain("5 000 ₼-dan yuxarı")
    expect(words(at("limit-step-2"))).toContain("MaliyyəKamran")
    await border("900")
    expect(words(at("border-says"))).toBe("1 000 ₼-dan böyük məbləğ yazın.")
    expect(container.querySelector("#step-border")!.getAttribute("aria-invalid")).toBe("true")
    await press(at("limit-edit-1"))
    await border("7000")
    expect(words(at("border-says"))).toContain("Növbəti pillə 5 000 ₼-dan başlayır")
    await press(named("Əvvəlki kimi qalsın"))
    expect(at("limit-step-2")).toBeNull()
    expect(at("limits-unsaved")).toBeNull()
    expect(saved).toEqual([])
  })

  it("a role nobody has and a person who left are told before an order waits there", async () => {
    await open({ approvalRules: [TWO[0], { minAmount: 1000, maxAmount: null, approvers: [M, F, { userId: "gone" }] }], people: PEOPLE.filter((one) => one.role !== "finance"), missing: [{ id: "gone", name: "Rauf Nümunəli", left: true }] })
    expect(words(at("limits-hole"))).toContain("«Maliyyə» vəzifəsində heç kim yoxdur. 1 000 ₼-dan böyük sifarişi orada yalnız administrator keçirə bilər.")
    expect(at("try-way")!.dataset.waits).toBe("true")
    expect(words(at("way-waits"))).toBe("Administratoru gözləyəcək«Maliyyə» vəzifəsində heç kim yoxdur")
    expect(words(at("limit-step-1"))).toContain("Rauf Nümunəliartıq işləmir")
    await press(named("Başqasını seç"))
    await press(named("Maliyyə: çıxar", at("step-queue")!))
    expect(words(at("limits-hole"))).toContain("Rauf Nümunəli artıq təsdiqləyə bilmir.")
    await press(named("Rauf Nümunəli: çıxar", at("step-queue")!))
    expect(at("limits-hole")).toBeNull()
    expect(at("way-goes")).toBeTruthy()
  })

  it("an organization without a rule begins from a ready one", async () => {
    await open({ approvalRules: [], recent: [] })
    expect(words(at("limits-rule"))).toContain("Hələ qayda yoxdur: hər sifarişi rəhbər təsdiqləyir")
    await press(at("ready-3"))
    expect(words(at("limits-rule")!.querySelector("h2"))).toBe("1 000 ₼-dək bir, 10 000 ₼-dək iki, ondan yuxarı üç nəfər təsdiqləyir")
    await press(at("limits-save"))
    expect((saved[0] as { approvalRules: unknown[] }).approvalRules).toHaveLength(3)
  })

  it("everybody but an administrator looks and changes nothing; prices hidden — no counts", async () => {
    who.role = "sales"
    await open({ recent: null })
    expect(words(at("limits-read-only"))).toBe("Qaydanı yalnız administrator dəyişir.")
    for (const id of ["limit-edit-0", "limit-add", "limit-count-0", "limits-ready"]) expect(at(id), id).toBeNull()
    expect(at("try-way")).toBeTruthy()
  })

  it("a refusal is said in words and nothing is lost", async () => {
    await open()
    await press(at("limit-edit-0"))
    await press(at("add-admin"))
    refusal = { status: 400, code: "UNKNOWN_USER" }
    await press(at("limits-save"))
    expect(toast.error).toHaveBeenCalledWith("Seçilən adamlardan biri artıq işləmir. Onu başqası ilə əvəz edin.")
    expect(at("limits-unsaved")).toBeTruthy()
    expect(words(at("limit-step-0"))).toContain("AdministratorLeyla")
  })

  it("the two other rules of the page save themselves and leave an unsaved ladder alone", async () => {
    await open()
    await press(at("limit-edit-0"))
    await press(at("add-admin"))
    await press(at("tender-from-10000"))
    await press(at("only-approved-on"))
    const sent = (fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls.filter(([, init]) => init?.method === "PATCH").map(([, init]) => JSON.parse(String(init!.body)))
    expect(sent).toEqual([{ tenderFrom: 10000 }, { onlyApprovedSuppliers: true }])
    expect(words(at("tender-from-now"))).toContain("10 000 ₼")
    expect(at("limits-unsaved")).toBeTruthy()
    expect(words(at("limit-step-0"))).toContain("AdministratorLeyla")
    expect(saved).toEqual([])
  })

  it("reads a typed sum the way people write it", () => {
    expect(["1 000", "1,000", "1.000", "12 500,50", "1000.5", "2 500 ₼", ""].map(typedSumOf)).toEqual([1000, 1000, 1000, 12500.5, 1000.5, 2500, 0])
  })
})
