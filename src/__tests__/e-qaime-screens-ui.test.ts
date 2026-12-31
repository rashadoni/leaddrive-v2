// @vitest-environment jsdom
// «E-qaimə» (docs/mockups/e-qaime): the list by what there is to do, the payment written from it and taken back, one
// invoice, the check of the companies, purchases and sales — the real screens in jsdom, in Azerbaijani, on an invented
// printing house. The rules are lib-e-qaime-board.test.ts and lib-e-qaime-analysis.test.ts, the routes e-qaime-postgres.test.ts.
import { act, createElement, type FunctionComponent } from "react"
import { createRoot, type Root } from "react-dom/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { printingHouse } from "./fixtures/e-qaime-printing-house"

const state = vi.hoisted(() => ({ role: "manager", modules: {} as Record<string, boolean>, id: "" }))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/az.json")
  const kept = new Map<string, unknown>()
  return {
    ...actual, useLocale: () => "az",
    useTranslations: (namespace: string) => {
      if (!kept.has(namespace)) kept.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }))
      return kept.get(namespace)
    },
  }
})
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react")
  const listen = (onChange: () => void) => { window.addEventListener("address", onChange); return () => window.removeEventListener("address", onChange) }
  return { useSearchParams: () => new URLSearchParams(useSyncExternalStore(listen, () => window.location.search)), useParams: () => ({ id: state.id }), usePathname: () => window.location.pathname, useRouter: () => ({ push: () => undefined }) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: state.role, modules: state.modules, plan: "starter" } }, status: "authenticated" }) }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
const said = vi.hoisted(() => ({ list: [] as string[], undo: null as null | (() => void) }))
vi.mock("sonner", () => ({ toast: { success: (text: string, options?: { action?: { onClick: () => void } }) => { said.list.push(text); if (options?.action) said.undo = options.action.onClick }, error: (text: string) => said.list.push(`! ${text}`) } }))
import { EQaimeBoardPage } from "@/components/finance/e-qaime/board"
import { EQaimeCardPage } from "@/components/finance/e-qaime/card"
import { E_QAIME_EXTENSION_VERSION } from "@/lib/finance/e-qaime-extension"

let house: ReturnType<typeof printingHouse>
let box: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T08:00:00Z") })
  Object.assign(state, { role: "manager", modules: {}, id: "" })
  Object.assign(said, { list: [], undo: null })
  house = printingHouse()
  const push = History.prototype.pushState
  vi.spyOn(window.history, "pushState").mockImplementation(function (this: History, ...args) { push.apply(window.history, args); window.dispatchEvent(new Event("address")) })
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const [status, body] = house.answer(init?.method ?? "GET", String(input), typeof init?.body === "string" ? JSON.parse(init.body) : undefined)
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  }))
  box = document.body.appendChild(document.createElement("div"))
  root = createRoot(box)
})
afterEach(async () => { await act(async () => root.unmount()); box.remove(); document.documentElement.removeAttribute("data-leaddrive-eqaime"); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

const settle = (ms = 30) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
const open = async (Screen: FunctionComponent, address: string) => {
  window.history.replaceState(null, "", address)
  await act(async () => root.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, createElement(Screen))))
  // The view under the band asks for its own data once the band is there.
  for (let turn = 0; turn < 60 && (turn < 2 || document.querySelector('[role="status"][aria-label="Yüklənir"]')); turn++) await settle(15)
}
const list = (query = "") => open(EQaimeBoardPage, `/finance/e-qaime${query}`)
const card = (id: string) => { state.id = id; return open(EQaimeCardPage, `/finance/e-qaime/${id}`) }
const at = (id: string, within: ParentNode = document) => within.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => at(id)?.textContent?.replace(/\u00a0/g, " ") ?? ""
const row = (id: string) => document.querySelector<HTMLElement>(`[data-testid="eqaime-row"][data-id="${id}"]`)
const click = async (element: HTMLElement | null, ms?: number) => { expect(element).toBeTruthy(); await act(async () => element!.click()); await settle(ms) }
const pick = async (id: string, value: string) => { await act(async () => { const field = at(id) as HTMLSelectElement; field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })) }); await settle() }
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-testid="eqaime-row"]')].map((one) => [one.dataset.group, one.dataset.id])

describe("the list", () => {
  it("stands by what there is to do, the longest waiting first; what is cancelled is only counted", async () => {
    await list()
    expect(rows()).toEqual([["answer", "i10733"], ["answer", "i10920"], ["answer", "i10815"], ["pay", "i10107"], ["pay", "i10350"], ["done", "i10906"], ["done", "i10041"]])
    expect(text("hero-title")).toBe("3 qaimə cavabınızı gözləyir")
    expect(text("group-answer")).toContain("3 qaimə, 7 729,00 ₼")
    expect(row("i10733")!.textContent).toContain("16 gün gözləyir")
    expect(row("i10920")!.textContent).toContain("Şirkəti yoxlayın")
    expect(at("row-portal", row("i10733")!)!.getAttribute("href")).toBe("https://new.e-taxes.gov.az/")
    expect(text("hero-bought")).toContain("12 496,20 ₼")
    expect(text("cancelled")).toContain("1")
    await click(at("cancelled")!.querySelector("button"))
    expect(rows().at(-1)).toEqual(["off", "i10204"])
  })
  it("opens the other direction, a month and a search by the address", async () => {
    await list()
    await click(at("side-outbox"))
    expect(window.location.search).toBe("?side=outbox")
    expect(rows()).toEqual([["refused", "o10480"], ["sent", "o10003"], ["agreed", "o10816"]])
    await click(at("side-inbox"))
    await pick("eqaime-period", "2026-11")
    expect(window.location.search).toBe("?period=2026-11")
    expect(rows()).toEqual([["done", "i10001"]])
    expect(at("eqaime-excel")!.getAttribute("href")).toContain("from=2026-11-01&to=2026-11-30")
    // The band says what waits, whatever month is picked below it.
    expect(text("hero-title")).toBe("3 qaimə cavabınızı gözləyir")
  })
  it("writes a payment at one press with the day chosen, and takes it back from the message", async () => {
    await list()
    await click(at("row-pay", row("i10350")!))
    expect(text("pay-box")).toContain("354,00 ₼, son gün 12 yanvar 2027")
    await click([...at("pay-box")!.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent === "30 gün")!)
    await click(at("pay-go"))
    expect(house.state.sent).toEqual([["POST", "/api/finance/e-qaime/i10350/bill", { dueDate: "2027-01-27" }]])
    expect(said.list).toEqual(["Ödənişə yazıldı, son gün 27 yanvar 2027"])
    expect(row("i10350")!.dataset.group).toBe("done")
    await act(async () => said.undo!()); await settle()
    expect(house.state.sent.at(-1)!.slice(0, 2)).toEqual(["POST", "/api/finance/e-qaime/i10350/bill/undo"])
    expect(said.list.at(-1)).toBe("Geri alındı")
    expect(row("i10350")!.dataset.group).toBe("pay")
  })
  it("asks about a bill that looks the same before a second one is written", async () => {
    await list()
    expect(row("i10107")!.textContent).toContain("Oxşar hesab tapılıb")
    await click(at("row-pay", row("i10107")!))
    expect(text("similar")).toContain("Bu alış artıq yazılıb? A-1158, 1 180,00 ₼")
    await click(at("similar-another"))
    await click(at("pay-go"))
    expect(house.state.sent.at(-1)![2]).toEqual({ dueDate: "2027-01-12", evenIfSimilar: true })
  })
  it("«nothing to pay» sets it aside, and a refusal is said in words", async () => {
    await list()
    house.state.refuse = { status: 409, body: { code: "INVOICE_DEAD" } }
    await click(at("row-pay", row("i10350")!))
    await click(at("pay-none"))
    expect(said.list).toEqual(["! Qaimə ləğv edilib və ya ondan imtina olunub."])
    house.state.refuse = null
    await click(at("pay-none"))
    expect(row("i10350")!.textContent).toContain("Belə qeyd etmisiniz")
  })
  it("draws nothing the server would refuse for one who only reads", async () => {
    state.role = "viewer"
    await list()
    expect(["row-pay", "row-portal", "hero-answer", "hero-refresh"].map((id) => at(id))).toEqual([null, null, null, null])
    expect(rows()).toHaveLength(7)
  })
})

describe("the extension", () => {
  it("before the first reading there are three steps, and how to install it opens under them", async () => {
    house.state.empty = true
    await list()
    expect(at("eqaime-hero")).toBeNull()
    await click(at("first-go"))
    expect(at("install-steps")!.querySelectorAll("li")).toHaveLength(4)
    expect(at("install-get")!.getAttribute("href")).toBe("/downloads/leaddrive-e-qaime.zip")
    // Installed from a file: the folder has to stay where it was unpacked.
    expect(at("install-steps")!.textContent).toContain("silməyin")
    // Chrome stops such an extension when its developer mode is off.
    expect(at("install-steps")!.textContent).toContain("yanılı qalsın")
    // The lesson about exactly these steps is one press away.
    const opened = vi.fn((event: Event) => (event as CustomEvent<{ slug: string }>).detail.slug)
    window.addEventListener("leaddrive:open-help-video", opened)
    await click(at("install-lesson"))
    window.removeEventListener("leaddrive:open-help-video", opened)
    expect(opened.mock.results.map((one) => one.value)).toEqual(["finance-e-qaime-install"])
  })
  it("a cabinet that was read and holds nothing is not asked to install again, and can be left to refresh by itself", async () => {
    Object.assign(house.state, { empty: true, readings: [{ minute: 677, fresh: 0 }] })
    await list()
    expect(at("first-day")).toBeNull()
    expect(text("hero-title")).toBe("Portalda qaimə yoxdur")
    expect(text("auto-text")).toContain("11:17")
    await click(at("auto-on"))
    expect(house.state.sent.at(-1)![2]).toMatchObject({ on: true })
  })
  it("«Yenilə» opens the portal where it is installed, and the steps where it is not", async () => {
    const asked = vi.spyOn(window, "postMessage")
    await list()
    await click(at("hero-refresh"))
    expect(at("install-steps")).toBeTruthy()
    await act(async () => document.documentElement.setAttribute("data-leaddrive-eqaime", E_QAIME_EXTENSION_VERSION)); await settle()
    expect(at("install-steps")).toBeNull()
    expect(at("extension-old")).toBeNull()
    await click(at("hero-refresh"))
    expect(asked.mock.calls.at(-1)?.[0]).toEqual({ source: "leaddrive-crm", type: "eqaime-open-portal" })
  })
  it("an older one is named with both versions and the way to renew it, and still reads the portal", async () => {
    document.documentElement.setAttribute("data-leaddrive-eqaime", "0.9")
    const asked = vi.spyOn(window, "postMessage")
    await list()
    expect(at("extension-old")!.textContent).toContain("0.9")
    expect(at("extension-old")!.textContent).toContain(E_QAIME_EXTENSION_VERSION)
    expect(at("renew-steps")).toBeNull()
    await click(at("extension-renew"))
    expect(at("renew-steps")!.querySelectorAll("li")).toHaveLength(4)
    expect(at("renew-steps")!.querySelector("a")!.getAttribute("href")).toBe("/downloads/leaddrive-e-qaime.zip")
    await click(at("hero-refresh"))
    expect(asked.mock.calls.at(-1)?.[0]).toEqual({ source: "leaddrive-crm", type: "eqaime-open-portal" })
    // Renewed, and the page read again: nothing to say any more.
    await act(async () => document.documentElement.setAttribute("data-leaddrive-eqaime", E_QAIME_EXTENSION_VERSION)); await settle()
    expect(at("extension-old")).toBeNull()
    expect(at("renew-steps")).toBeNull()
  })
  it("who only reads «Finance» is not asked to renew it", async () => {
    state.role = "viewer"
    document.documentElement.setAttribute("data-leaddrive-eqaime", "0.9")
    await list()
    expect(at("eqaime-hero")).toBeTruthy()
    expect(at("extension-old")).toBeNull()
  })
})

describe("one invoice", () => {
  it("waits for the answer: the portal is the one button, and a price that went up is told", async () => {
    await card("i10733")
    expect(text("eqaime-card-state")).toBe("Cavabınızı 16 gün gözləyir")
    expect(at("card-portal")).toBeTruthy()
    expect(at("pay-box")).toBeNull()
    expect(text("card-prices")).toMatch(/Ofset kağızı A3.*8,20.*9,10 ₼ \/ paçka.*\+11%.*14 noyabr/)
    expect(text("card-prices")).not.toContain("Karton")
    expect(at("eqaime-way")!.querySelector("[aria-current]")!.textContent).toBe("Cavab gözləyir")
  })
  it("ties the bill entered by hand, and unties it", async () => {
    await card("i10107")
    await click(at("similar-same"))
    expect(house.state.sent.at(-1)).toEqual(["POST", "/api/finance/e-qaime/i10107/bill", { billId: "by-hand" }])
    expect(at("card-payment")!.getAttribute("href")).toBe("/finance/pay/bill-by-hand")
    await click(at("card-untie"))
    expect(at("similar")).toBeTruthy()
  })
  it("offers the warehouse only where there is one, and says an unknown invoice is not there", async () => {
    await card("i10815")
    expect(at("card-goods")).toBeNull()
    await act(async () => root.render(null))
    state.modules = { warehouse: true }
    await card("i10815")
    expect(at("card-goods")).toBeTruthy()
    await act(async () => root.render(null))
    await card("i99999")
    expect(text("eqaime-card-none")).toContain("Belə qaimə yoxdur.")
  })
  it("asks the registry about the company at a press", async () => {
    await card("i10350")
    expect(text("card-company")).toContain("Yoxlanılmayıb")
    await click(at("card-check"))
    expect(house.state.sent).toEqual([["POST", "/api/finance/e-qaime/risks/check", { voen: "1701200750" }]])
    expect(text("card-company")).toContain("Qeyd yoxdur")
  })
})

describe("the companies", () => {
  it("those with a remark come first; one press asks those left, one by one, the biggest first", async () => {
    await list("?view=checks")
    expect(house.state.sent).toEqual([])
    expect(text("checks-title")).toBe("Rəngli Çap MMC: diqqət edin")
    expect(text("risk-1701200426")).toContain("Vaxtı keçmiş vergi borcu")
    await click(at("check-next"), 200)
    expect(house.state.sent.map(([, , body]) => (body as { voen: string }).voen)).toEqual(["1701200534", "1701100129", "1701200750", "1701200868"])
    expect(document.querySelectorAll('[data-state="unchecked"]')).toHaveLength(0)
  })
  it("stops at the first silence of the registry and says so", async () => {
    await list("?view=checks")
    house.state.refuse = { status: 502, body: { code: "REGISTRY_UNAVAILABLE" } }
    await click(at("check-next"), 100)
    expect(house.state.sent).toHaveLength(1)
    expect(text("eqaime-checks")).toContain("Vergi orqanının reyestri cavab vermir")
  })
})

it("purchases and sales: against the same days before, whose price moved and what it cost", async () => {
  await list("?view=sums")
  expect(text("sums-net")).toBe("10 590,00 ₼")
  expect(text("sums-change")).toBe("1 noyabr – 28 noyabr ilə müqayisədə 740% çox")
  expect([...document.querySelectorAll('[data-testid="price-change"]')].map((one) => one.textContent!.replace(/\u00a0/g, " "))).toEqual([expect.stringMatching(/Ofset kağızı A3.*\+11%90,00 ₼ artıq/), expect.stringMatching(/Laminasiya.*−6,2%20,00 ₼ qənaət/)])
  await click(at("side-sold"))
  expect(text("sums-net")).toBe("4 200,00 ₼")
})

describe("«Qaimələr özü yenilənir»", () => {
  const turnedOn = { on: true, every: 15 as const, from: 9, to: 18, days: "work" as const, people: ["u-1"], push: true }
  it("off until one press, and whoever pressed hears of the new ones", async () => {
    await list()
    expect([at("auto-band")!.dataset.state, text("auto-title"), at("auto-line")]).toEqual(["off", "Qaimələr özü yenilənmir", null])
    await click(at("auto-on"))
    expect(house.state.sent).toEqual([["PUT", "/api/finance/e-qaime/auto", turnedOn]])
    expect(at("auto-band")!.dataset.state).toBe("signin")
    // Nothing can read by itself without the extension: the steps open at once.
    expect(at("install-steps")).toBeTruthy()
  })
  it("says when it read, shows the day and marks what came", async () => {
    Object.assign(house.state, { auto: turnedOn, readings: [{ minute: 615, fresh: 1 }, { minute: 705, fresh: 2 }], came: [{ id: "i10733", minute: 705 }] })
    await list()
    expect(text("auto-text")).toBe("Axırıncı dəfə oxunub: 11:45. Növbəti: 12:00. Bu gün 1 yeni qaimə gəlib.")
    expect([...document.querySelectorAll('[data-testid="auto-mark"]')].map((one) => one.textContent)).toEqual(["+1", "+2"])
    expect(document.querySelectorAll('[data-tick="missed"]')).toHaveLength(0)
    expect(at("row-new", row("i10733")!)!.textContent).toBe("Yeni, 11:45")
    expect(document.querySelectorAll('[data-testid="row-new"]')).toHaveLength(1)
  })
  it("calls for the sign-in with one button that opens the portal", async () => {
    document.documentElement.setAttribute("data-leaddrive-eqaime", E_QAIME_EXTENSION_VERSION)
    const asked = vi.spyOn(window, "postMessage")
    Object.assign(house.state, { auto: turnedOn, readings: [{ minute: 615, fresh: 0 }] })
    await list()
    expect([at("auto-band")!.dataset.state, text("auto-signin")]).toEqual(["stopped", "Yenidən daxil ol"])
    expect(document.querySelectorAll('[data-tick="missed"]').length).toBeGreaterThan(0)
    await click(at("auto-signin"))
    expect(asked.mock.calls.at(-1)?.[0]).toEqual({ source: "leaddrive-crm", type: "eqaime-open-portal" })
  })
  it("the settings say how the day will go, and are sent as chosen", async () => {
    Object.assign(house.state, { auto: turnedOn, readings: [{ minute: 705, fresh: 0 }] })
    await list()
    await click(at("auto-settings"))
    expect(text("auto-day")).toContain("gün ərzində 37 dəfə")
    await click(document.querySelector('[data-choice="60"]'))
    await click(at("auto-to-minus"))
    await click(document.querySelectorAll<HTMLElement>('[data-testid="auto-person"]')[1])
    await click(at("auto-push"))
    expect(text("auto-day")).toContain("gün ərzində 9 dəfə")
    expect(text("auto-day")).toContain("Aygün Nəcəfova, Rauf Quliyev")
    house.state.refuse = { status: 400, body: { code: "PERSON_UNKNOWN" } }
    await click(at("auto-save"))
    expect(said.list.at(-1)).toContain("artıq Maliyyəni görmür")
    house.state.refuse = null
    await click(at("auto-save"))
    expect(house.state.sent.at(-1)![2]).toEqual({ ...turnedOn, every: 60, to: 17, people: ["u-1", "u-2"], push: false })
    expect(at("auto-panel")).toBeNull()
  })
  it("who only reads sees how it stands and no button", async () => {
    state.role = "viewer"
    Object.assign(house.state, { auto: turnedOn, readings: [{ minute: 615, fresh: 0 }] })
    await list()
    expect(at("auto-band")!.querySelectorAll("button")).toHaveLength(0)
  })
})
