// @vitest-environment jsdom
/**
 * «Из цеха на склад» as the foreman, the storekeeper and the accountant see it (ERP card 047a; the owner's pictures docs/mockups/erp-production): the orders that
 * wait, what is ready and what went into it, a material that is short, the report that is posted, the program's own form, and the card of the workshop's
 * order. The answers of the server are the real store's on a made-up furniture company. What the server keeps is proved in erp-production-postgres.
 */
import { readFileSync } from "node:fs"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ replaced: [] as string[], pushed: [] as string[], query: "", params: {} as Record<string, string> }))
const router = vi.hoisted(() => ({ push: (href: string) => { nav.pushed.push(href) }, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
const session = vi.hoisted(() => ({ user: {} as Record<string, unknown> }))
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/warehouse/production", useParams: () => nav.params, useSearchParams: () => new URLSearchParams(nav.query) }))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: session.user }, status: "authenticated" }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SCENE from "./fixtures/erp-production.json"
import ProductionOrderPage from "@/app/(dashboard)/manufacturing/orders/[id]/page"
import { DocumentEntriesPage } from "@/components/erp/document-entries"
import { ProductionHome } from "@/components/erp/production-home"
import { ProductionPage } from "@/components/erp/production-page"
import { accessibleNavItems } from "@/lib/nav-items"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: unknown }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } | null = () => null
let container: HTMLDivElement
let root: Root
const onError = vi.fn()
const ok = (data: unknown, status = 200) => ({ status, body: { success: true, data } })
type OrderKey = keyof typeof SCENE.stands
/** The server of the pages: the workshop, what a report opens with, the report, the order's card. */
const books = (state: { may?: boolean; blank?: object; card?: object; answer?: (call: Call) => { status?: number; body: unknown } | null } = {}) => (call: Call) => {
  const own = state.answer?.(call)
  if (own) return own
  const url = new URL(call.url, "http://localhost"), path = url.pathname.replace("/api/v1", ""), may = state.may ?? true
  if (path === "/accounting/movements") return ok(SCENE.moves)
  if (path === "/manufacturing/people") return ok({ people: [] })
  if (path.startsWith("/manufacturing/orders/")) return ok(SCENE.orders[path.split("/o-")[1] as OrderKey])
  if (path === "/warehouse/production" && call.method === "POST") return ok({ document: SCENE.card.document }, 201)
  if (path === "/warehouse/production") return url.searchParams.has("order") ? ok(SCENE.stands[url.searchParams.get("order")!.slice(2) as OrderKey]) : url.searchParams.has("list") ? ok(SCENE.list) : ok({ ...SCENE.home, mayWrite: may })
  if (path === "/warehouse/production/new") return ok({ ...SCENE.ready, ...state.blank, mayWrite: may })
  if (path === "/warehouse/production/stock") return ok({ items: {}, stock: { reyk50: "40.000" }, costs: {}, batches: {}, elsewhere: {} })
  if (path === "/warehouse/production/ask") return ok({ request: { id: "req-1", number: "PR-0007" } }, 201)
  if (path === "/warehouse/nomenclature") return ok({ items: [{ id: "reyk50", name: "Siyirmə reyki, 50 sm", unit: "cüt" }] })
  if (path.startsWith("/warehouse/production/")) return ok({ ...SCENE.card, mayWrite: may, ...state.card })
  return null
}
const open = (query: string, locale = "ru") => { nav.params = { id: "new" }; nav.query = query; return show(createElement(ProductionPage), locale) }
const posted = (locale = "ru") => { nav.params = { id: "d-new" }; nav.query = ""; return show(createElement(ProductionPage), locale) }
const orderCard = (key: OrderKey, locale = "ru") => { nav.params = { id: `o-${key}` }; return show(createElement(ProductionOrderPage), locale) }
/** What was sent, without the key of the press. */
const body = (method = "POST") => { const { key, ...rest } = sent(method)!.body as Record<string, unknown>; expect(String(key).length).toBeGreaterThan(7); return rest }
const LAM = "lam", REYK = "reyk"

beforeEach(() => {
  window.localStorage.clear()
  calls = []
  nav.replaced = []
  nav.pushed = []
  nav.query = ""
  nav.params = {}
  window.history.replaceState(null, "", "/warehouse/production")
  onError.mockReset()
  session.user = { id: "u1", role: "superadmin", organizationId: "org", modules: { accounting: true, warehouse: true, manufacturing: true, procurement: true } }
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const answer = respond(call) ?? { status: 404, body: { code: "NOT_FOUND" } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  expect(onError).not.toHaveBeenCalled()
})

const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  for (let turn = 0; turn < 4; turn += 1) await settle(5)
}
const find = <T extends Element = HTMLElement>(id: string) => container.querySelector<T>(`[data-testid="${id}"]`)
const at = <T extends Element = HTMLElement>(id: string): T => {
  const found = find<T>(id)
  if (!found) throw new Error(`nothing on the screen for ${id}`)
  return found
}
const text = (id: string) => at(id).textContent
const press = async (id: string) => { await act(async () => at(id).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle(5); await settle(5) }
async function type(id: string, value: string) {
  const el = at<HTMLInputElement>(id)
  await act(async () => { Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(el, value); el.dispatchEvent(new Event("input", { bubbles: true })) })
  await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
  await settle(5)
}
const sent = (method = "POST") => calls.filter((one) => one.method === method).at(-1)
const plain = (id: string) => text(id)!.replace(/\s+/g, " ").trim()

describe("the output of the workshop, as its people see it", () => {
  it("u2-B-499a: the orders that wait stand first, with their materials against the warehouse; a ready one is received by one press", async () => {
    respond = books()
    await show(createElement(ProductionHome, { filter: null }), "ru")
    expect([plain("workshop-order-o-ready"), plain("workshop-order-o-short")]).toEqual([
      "KRKitab rəfi “Ladin” × 6İS-0022 · Aysel HəsənovaLaminat lövhə, 16 mmнадо 19,2 · есть 92,2 m²Kənar lenti, 22 mmнадо 66 · есть 420 mVida dəstiнадо 6 · есть 36 dəstMetal ayaq, 72 smнадо 24 · есть 134 ədədГотовПринять на склад",
      "KSKomod “Söyüd” × 12İS-0023 · Mebel Evi MMCLaminat lövhə, 16 mmнадо 90 · есть 92,2 m²Kənar lenti, 22 mmнадо 216 · есть 420 mSiyirmə reyki, 40 smнадо 36 · есть 24 cütГотовне хватает 1 материалаЧего не хватает?",
    ])
    expect([at("order-go-o-ready").getAttribute("href"), at("order-go-o-short").getAttribute("href"), plain("order-go-o-work")]).toEqual(["/warehouse/production/new?order=o-ready&warehouse=main", "/warehouse/production/new?order=o-short&warehouse=main", "Принять готовое"])
    expect(plain("production-month")).toBe("6 ədədпришло из цеха на склад в этом месяце526,30 ₼ушло на них материаловПлановая ценазарплата и свет добавятся при закрытии месяцаВо что обошлось на сегодня?")
    expect(plain("production-last")).toBe("Последние выпускиKRKitab rəfi “Ladin” × 419 декабря · заказ İS-0021 · Əsas anbar246,40 ₼материалыKSKomod “Söyüd” × 212 декабря · без заказа · Əsas anbar279,90 ₼материалы")
  })

  it("u2-B-499a: who only reads is offered nothing to receive", async () => {
    respond = books({ may: false })
    await show(createElement(ProductionHome, { filter: null }), "az")
    expect([find("order-go-o-ready"), find("production-without-order")]).toEqual([null, null])
  })

  it("u2-B-491: the accountant's list has the program's columns", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = books()
    await show(createElement(ProductionHome, { filter: null }), "ru")
    expect(plain("production-sheet-list")).toBe("СоздатьДатаНомерПродукцияЗаказСкладОрганизацияМатериалы, ₼Комментарий19.12.2026 16:05:000000-000002Kitab rəfi “Ladin” × 4 ədədİS-0021Əsas anbarNümunə Ticarət MMC246,4012.12.2026 17:20:000000-000001Komod “Söyüd” × 2 ədədƏsas anbarNümunə Ticarət MMC279,90")
  })

  it("u2-B-493: less is ready — the materials follow the composition; the report goes with the order, the norm and the planned price", async () => {
    respond = books()
    await open("order=o-ready")
    expect(plain("production-changes")).toBe("Что изменится на складе?KRKitab rəfi “Ladin”4 → 10 ədəd+ 6LLLaminat lövhə, 16 mm92,2 → 73 m²− 19,2KLKənar lenti, 22 mm420 → 354 m− 66VDVida dəsti36 → 30 dəst− 6MAMetal ayaq, 72 sm134 → 110 ədəd− 24Материалы всего369,60 ₼Материалы на одну штуку61,60 ₼")
    expect(plain("production-plan")).toContain("85,00")
    await type("production-quantity", "4")
    expect(at<HTMLInputElement>(`material-quantity-${LAM}`).value).toBe("12,8")
    // What the person wrote by hand stays, whatever is made after it.
    await type(`material-quantity-${LAM}`, "14")
    expect(plain(`material-differs-${LAM}`)).toBe("на 1,2 m² больше нормыЛишнее тоже войдёт в стоимость изделияВписать по норме")
    await type("production-quantity", "5")
    expect([at<HTMLInputElement>(`material-quantity-${LAM}`).value, at<HTMLInputElement>("material-quantity-lent").value]).toEqual(["14", "55"])
    await press("production-post")
    expect(body()).toMatchObject({ orderId: "o-ready", warehouseId: "main", costAccount: "202.03.1", post: true, products: [{ itemId: "ref", quantity: "5.000", price: "85,00", specId: "sp-ref", specVersion: 3 }] })
    expect((body().materials as { itemId: string; quantity: string; norm: string }[]).map((one) => [one.itemId, one.quantity, one.norm])).toEqual([["lam", "14.000", "16.000"], ["lent", "55.000", "55.000"], ["vida", "5.000", "5.000"], ["ayaq", "20.000", "20.000"]])
    expect(nav.replaced.at(-1)).toContain("/warehouse/production/d-new")
  })

  it("u2-B-499a: more than was ordered is asked about first", async () => {
    respond = books()
    await open("order=o-ready", "az")
    await type("production-quantity", "7")
    await press("production-post")
    expect([sent(), find("problem-over") !== null]).toEqual([undefined, true])
    await press("production-over-yes")
    await press("production-post")
    expect(body()).toMatchObject({ over: true, products: [{ quantity: "7.000" }] })
  })

  it("u2-B-499b: a material is short — receive what it suffices for, ask «Закупки», or name another material; nothing goes by itself", async () => {
    respond = books({ blank: SCENE.short })
    await open("order=o-short")
    expect(plain("production-short")).toBe("Не хватает материалов. Что сделаем?Siyirmə reyki, 40 sm: 12 cütПринять 8 ədədМатериалов хватает ровно на столько. Остальное подождёт в заказе.Заявка в закупкиСоздастся заявка: 12 cüt. Выпуск подождёт.Цех взял другой материалВыберите, что взяли вместо него: состав изделия не изменится.")
    await press("production-post")
    expect([sent(), find("problem-short") !== null]).toEqual([undefined, true])
    await press("short-ask")
    expect(sent()!.body).toEqual({ orderId: "o-short", title: "Komod “Söyüd”", lines: [{ itemId: REYK, quantity: "12.000" }] })
    expect([plain("short-asked"), at("short-asked").getAttribute("href")]).toEqual(["Заявка PR-0007 созданаЗакупки её видят. Нажмите, чтобы открыть.", "/procurement/requests/req-1"])
    // Another material in this report alone.
    await press("short-swap")
    await type("name-material-input", "50")
    await settle(300)
    await press("name-material-reyk50")
    expect([find("production-short"), plain("material-reyk50")]).toEqual([null, "SRSiyirmə reyki, 50 smвместо «Siyirmə reyki, 40 sm»Заменить другим: Siyirmə reyki, 50 smна складе40 cütcüt"])
    await press("production-post")
    expect((body().materials as { itemId: string }[]).map((one) => one.itemId)).toEqual(["lam", "lent", "reyk50"])
    // What was named instead is not the order's own material from now on.
    expect(body().named).toEqual([])
  })

  it("u2-B-499b: as many as the materials suffice for", async () => {
    respond = books({ blank: SCENE.short })
    await open("order=o-short")
    await press("short-part")
    expect([at<HTMLInputElement>("production-quantity").value, at<HTMLInputElement>(`material-quantity-${REYK}`).value, find("production-short")]).toEqual(["8", "24", null])
  })

  it("u2-B-499: a material nobody tied to the warehouse is asked for by its name, and the order remembers the answer", async () => {
    respond = books({ blank: SCENE.unnamed })
    await open("order=o-work")
    await press("production-post")
    expect([sent(), plain("problem-material-Şüşə üzlük")]).toEqual([undefined, "Выберите, какой это товар на складе, или впишите количество 0."])
    await type("name-material-input", "reyk")
    await settle(300)
    await press("name-material-reyk50")
    await press("production-post")
    expect(body().named).toEqual([{ materialId: SCENE.unnamed.frame.source.composition[3].materialId, itemId: "reyk50" }])
  })

  it("u2-B-494: what was cut off is a line of its own, with its price", async () => {
    respond = books()
    await open("order=o-ready", "az")
    await press("add-waste-open")
    await type("add-waste-input", "reyk")
    await settle(300)
    await press("add-waste-reyk50")
    await type("waste-quantity-reyk50", "2")
    await type("waste-price-reyk50", "1")
    await press("production-post")
    expect(body().waste).toEqual([{ itemId: "reyk50", quantity: "2.000", price: "1" }])
  })

  it("u2-B-495: without the planned price it is not posted, and the place is named; a draft may wait without it", async () => {
    respond = books({ blank: { frame: { ...SCENE.ready.frame, source: { ...SCENE.ready.frame.source, planned: { price: null, from: null } } } } })
    await open("order=o-ready")
    await press("production-post")
    expect([sent(), plain("problem-price")]).toEqual([undefined, "Впишите плановую цену: без неё готовое на склад не войдёт."])
    await press("production-draft")
    expect(body()).not.toHaveProperty("post")
  })

  it("the report that is posted says what changed, what it wrote to the books and what comes next", async () => {
    respond = books()
    await posted()
    expect(plain("production-title")).toBe("Kitab rəfi “Ladin”: 6 ədəd на складе")
    expect(plain("production-went")).toBe("Что ушло?369,60 ₼LLLaminat lövhə, 16 mmпо составу19,2 m²278,40 ₼KLKənar lenti, 22 mmпо составу66 m39,60 ₼VDVida dəstiпо составу6 dəst25,20 ₼MAMetal ayaq, 72 smпо составу24 ədəd26,40 ₼Зарплата, свет и оборудование добавятся при закрытии месяца, тогда цена станет настоящей.")
    expect(plain("entries-in-place")).toBe("Что записано в учёт?ПроведёнГотовое пришло на складпо плановой цене, при закрытии месяца она станет настоящей204.01202.03.1510,00 ₼Материалы ушли в цехматериал ушёл со склада, это расход производства202.03.1205.01369,60 ₼")
    expect(["next-sale", "next-transfer", "next-production"].map((id) => plain(id))).toEqual(["Продать клиентуAysel Həsənova: 6 ədəd. Откроется черновик продажи.", "Отправить в магазин6 ədəd. Откроется черновик перемещения.", "Следующий выпускДругие заказы цеха"])
    await press("production-edit")
    await type("production-quantity", "5")
    await press("production-post")
    expect(sent("PATCH")!.url).toBe("/api/v1/warehouse/production/d-new")
    expect(body("PATCH")).toMatchObject({ updatedAt: SCENE.card.document.updatedAt, products: [{ quantity: "5.000" }] })
  })

  it("u2-B-496: «Что записано в учёт?» says the entries of the report in plain words", async () => {
    respond = books()
    nav.query = "document=d-new"
    await show(createElement(DocumentEntriesPage), "ru")
    const said = container.textContent!.replace(/\s+/g, " ")
    expect(said).toContain("510,00 ₼Дт 204.01Готовая продукция на складеKitab rəfi “Ladin”6 ədədКт 202.03.1Расходы цеха")
    expect(said).toContain("278,40 ₼Дт 202.03.1Расходы цехаMaterialların silinməsiКт 205.01Товары на складеLaminat lövhə, 16 mm19,2 m² из прихода 2 декабря")
  })

  it("u2-B-492: the accountant's form has the tables of the program, the plan and the account of ready goods", async () => {
    window.localStorage.setItem("ld-erp-look", "sheet")
    respond = books()
    await open("order=o-ready")
    expect([at<HTMLSelectElement>("sheet-cost-account").value, plain("sheet-order"), plain("sheet-account-ref"), plain("sheet-plan-sum")]).toEqual(["202.03.1", "İS-0022 · Aysel Həsənova", "204.01", "510,00"])
    expect(plain("production-lines")).toBe("Продукция (1)Возвратные отходыМатериалы (4)NПродукцияКоличествоЦена плановаяСумма плановаяСчёт учётаНоменклатурная группаСпецификация1ədəd204.01Mebelверсия 3Всего510,00")
    await press("sheet-tab-material")
    expect(plain("production-lines")).toBe("Продукция (1)Возвратные отходыМатериалы (4) ЗаполнитьNНоменклатураКоличествоСчёт учётаСтатья затратПродукцияНоменклатурная группаПо составуОстаток1m²205.01Materialların silinməsi<Авто>Kitab rəfi “Ladin”Mebel19,292,22m205.01Materialların silinməsi<Авто>Kitab rəfi “Ladin”Mebel664203dəst205.01Materialların silinməsi<Авто>Kitab rəfi “Ladin”Mebel6364ədəd205.01Materialların silinməsi<Авто>Kitab rəfi “Ladin”Mebel24134")
  })

  it("the workshop's card hands the ready goods over, shows the materials of the warehouse and what a piece comes to", async () => {
    respond = books()
    await orderCard("ready")
    expect(plain("next-step")).toBe("Готово, сдайте на складМатериалы спишутся, 6 ədəd встанет на склад. Продажу клиенту оформляют потом.Сдать на складВыдан клиенту")
    expect(at("hand-over").getAttribute("href")).toBe("/warehouse/production/new?order=o-ready")
    expect([...container.querySelectorAll('[data-testid="material-row"]')].map((one) => one.textContent!.replace(/\s+/g, " "))).toEqual(["Laminat lövhə, 16 mmна складе92,2 m²надо 19,2 m²", "Kənar lenti, 22 mmна складе420 mнадо 66 m", "Vida dəstiна складе36 dəstнадо 6 dəst", "Metal ayaq, 72 smна складе134 ədədнадо 24 ədəd"])
    expect(plain("piece-cost")).toBe("Во что обходится 1 ədəd?Материалы по цене склада61,89 AZNРабота, 1 ч 20 мин16,00 AZNПо плану77,89 AZN")
  })

  it("the workshop's card remembers what was handed over; without the warehouse it stays as it was", async () => {
    respond = books()
    await orderCard("old")
    expect([plain("handed-over"), at("handed-over").querySelector("a")?.getAttribute("href"), find("hand-over")]).toEqual(["Сдано на склад19 декабря4 ədəd", `/warehouse/production/${SCENE.stands.old.documents[0].id}`, null])
    await act(async () => root.unmount())
    root = createRoot(container)
    session.user = { ...session.user, role: "manager", modules: { manufacturing: true } }
    calls = []
    await orderCard("ready")
    expect([calls.some((one) => one.url.includes("/warehouse/")), find("hand-over"), find("stages-done"), find("piece-cost")]).toEqual([false, null, null, null])
  })

  it("the menu has the screen only where both «Склад» and «Производство» are on", () => {
    const shown = (modules: Record<string, boolean>) => accessibleNavItems({ plan: "enterprise", addons: [], modules, role: "admin" }).some((item) => item.href === "/warehouse/production")
    expect([shown({ warehouse: true, manufacturing: true }), shown({ warehouse: true, manufacturing: false }), shown({ warehouse: false, manufacturing: true })]).toEqual([true, false, false])
  })
})
