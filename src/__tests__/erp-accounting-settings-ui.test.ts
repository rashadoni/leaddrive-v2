// @vitest-environment jsdom
/** ERP cards 008–010: «Главное → Настройки» as a person sees it, on the real components. The API is `fetch`. */
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { act, createElement, Suspense, type ComponentProps, type FunctionComponent, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const nav = vi.hoisted(() => ({ query: "", replaced: [] as string[] }))
const router = vi.hoisted(() => ({ push: () => {}, replace: (href: string) => { nav.replaced.push(href) }, refresh: () => {}, back: () => {} }))
vi.mock("next/navigation", () => ({
  useRouter: () => router, usePathname: () => "/accounting/documents", useSearchParams: () => new URLSearchParams(nav.query),
}))
vi.mock("next/link", async () => {
  const react = await import("react")
  return { default: react.forwardRef(({ href, children, ...rest }: { href: string; children?: ReactNode }, ref) => react.createElement("a", { href, ref, ...rest }, children)) }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import SettingsPage from "@/app/(dashboard)/accounting/settings/page"
import FunctionalityPage from "@/app/(dashboard)/accounting/settings/functionality/page"
import ParametersPage from "@/app/(dashboard)/accounting/settings/parameters/page"
import ChartPage from "@/app/(dashboard)/accounting/settings/chart/page"
import ChartSetupPage from "@/app/(dashboard)/accounting/settings/parameters/chart/page"
import PolicyPage from "@/app/(dashboard)/accounting/settings/policy/page"
import TaxesPage from "@/app/(dashboard)/accounting/settings/taxes/page"
import OrganizationsPage from "@/app/(dashboard)/accounting/settings/organizations/page"
import OrganizationPage from "@/app/(dashboard)/accounting/settings/organizations/[id]/page"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { NEW_POLICY, type PolicyRecord } from "@/lib/erp/accounting-settings"
import { parseSupply, type ChartAccount } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import { FUNCTIONALITY, workingParts } from "@/lib/erp/functionality"
import type { SettingsState } from "@/lib/erp/settings-menu"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const Provider = NextIntlClientProvider as FunctionComponent<Omit<ComponentProps<typeof NextIntlClientProvider>, "children"> & { children?: ReactNode }>
const words = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))

type Call = { method: string; url: string; body: Record<string, unknown> | null }
let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } = () => ({ status: 404, body: { code: "NOT_FOUND" } })
let container: HTMLDivElement
let root: Root
const onError = vi.fn()

beforeEach(() => {
  calls = []
  nav.query = ""
  nav.replaced = []
  onError.mockReset()
  container = document.body.appendChild(document.createElement("div"))
  root = createRoot(container)
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : null }
    calls.push(call)
    const { status = 200, body } = respond(call)
    return new Response(JSON.stringify(body), { status })
  }))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  // Not one word of the screen is missing in the language it was shown in.
  expect(onError).not.toHaveBeenCalled()
})

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function show(element: ReactNode, locale = "az") {
  await act(async () => root.render(createElement(Provider, { locale, messages: words(locale), timeZone: "UTC", onError }, createElement(Suspense, null, element))))
  await settle()
  await settle()
}
const at = <T extends Element = HTMLElement>(selector: string): T => {
  const found = container.querySelector<T>(selector)
  if (!found) throw new Error(`nothing on the screen for ${selector}`)
  return found
}
const button = (label: string, scope: ParentNode = container) => {
  const found = [...scope.querySelectorAll("button")].find((el) => el.textContent?.trim() === label)
  if (!found) throw new Error(`no button «${label}»`)
  return found
}
const press = async (el: Element) => { await act(async () => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))); await settle() }
async function type(selector: string, value: string) {
  const input = at<HTMLInputElement>(selector)
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await act(async () => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })))
}
const submit = async (form: Element) => { await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))); await settle() }

const ORGANIZATION = {
  id: "org-1", shortName: "Nümunə MMC", fullName: 'Məhdud məsuliyyətli cəmiyyət "Nümunə"', name: "Nümunə MMC", prefix: "NM", voen: "", bankName: "", bankAccount: "",
  address: "", phone: "", state: "setup", updatedAt: "2026-12-21T10:00:00.000Z",
}

describe("«Настройки» of the books", () => {
  it.each(["az", "ru", "en"])("u1-A-01: names the forms where the accountant looks for them, in %s", async (locale) => {
    await show(createElement(SettingsPage), locale)
    const w = words(locale).accountingSettings
    const names = (group: string) => [...at(`[data-testid="erp-settings-${group}"]`).querySelectorAll("li")].map((li) => li.getAttribute("data-testid")!.replace("erp-settings-item-", ""))
    expect(names("settings").sort()).toEqual(["accountRules", "chart", "functionality", "money", "organizations", "policy", "taxes"])
    expect(names("start")).toEqual(["opening"])
    expect(names("administration")).toEqual(["parameters", "posting", "access", "ban"])
    for (const id of [...names("settings"), ...names("start"), ...names("administration")]) {
      const item = at(`[data-testid="erp-settings-item-${id}"]`)
      expect(item.textContent).toContain(w.items[id].name)
      // A form either opens or says that it is being prepared — never a link to nowhere.
      expect(item.querySelector("a") ? !item.textContent!.includes(w.soon) : item.textContent!.includes(w.soon), id).toBe(true)
    }
    if (locale === "az") {
      expect([w.title, w.items.functionality.name, w.items.organizations.name, w.items.taxes.name, w.items.policy.name, w.items.chart.name, w.items.opening.name, w.items.parameters.name, w.items.posting.name])
        .toEqual(["Sazlanmalar", "Funksionallıq", "Təşkilatlar", "Vergilər və hesabatlar", "Uçot siyasəti", "Hesablar planı", "Qalıqların daxil edilməsi köməkçisi", "Uçot parametrləri", "Sənədlərin tətbiq edilməsi"])
    }
  })

  it("u1-A-01: every address the menu gives has its page", async () => {
    await show(createElement(SettingsPage))
    const hrefs = [...container.querySelectorAll("li a")].map((a) => a.getAttribute("href")!)
    expect(hrefs).toContain("/accounting/settings/organizations")
    for (const href of hrefs) expect(statSync(path.join("src/app/(dashboard)", href, "page.tsx")).isFile(), href).toBe(true)
  })

  it("u1-A-02: shows the order the books are set up in, balances last", async () => {
    await show(createElement(SettingsPage), "ru")
    expect([...at('[data-testid="erp-setup-order"]').querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "1Функциональность", "2Параметры учёта", "3Учётная политика", "4Налоги и отчёты", "5Справочники", "6Помощник ввода остатков",
    ])
  })

  it("each tile says how it is set now, and marks what asks to be looked at", async () => {
    const state: SettingsState = {
      today: "2026-12-29", organizations: { count: 1, name: "LD TEST MMC", withoutVoen: 0 }, policy: { vatSplit: false }, taxes: { vatPayer: true, profitRate: "20" }, chart: { accounts: 312 }, accountRules: { own: 0 },
      money: { banks: 2, customerDays: 14, supplierDays: 0, invoiceDays: 0 }, parameters: { vatOnTop: true }, posting: { costFrom: "2026-10-01", negative: false }, access: { people: 3 }, ban: { until: "2026-11-30" },
      opening: { on: "2026-09-30", entered: true, live: true }, directories: true,
    }
    respond = () => ({ body: { success: true, data: { state } } })
    await show(createElement(SettingsPage), "ru")
    const now = (id: string) => at(`[data-testid="now-${id}"]`).textContent
    expect(["organizations", "policy", "taxes", "chart", "accountRules", "money", "parameters", "posting", "access", "ban", "opening"].map(now)).toEqual([
      "LD TEST MMC", "НДС остаётся в доходе", "Платим НДС, налог на прибыль 20 %", "312 счетов", "Всё ставит программа", "2 счёта в банке, покупателю на оплату 14 дней", "НДС сверху цены",
      "Себестоимость считается с октября 2026", "Работа есть у 3 человек", "Последний закрытый день: 30 ноября", "Введены на 30 сентября",
    ])
    // A VAT payer whose sales keep the VAT inside the income is the only thing to look at here.
    expect([...container.querySelectorAll('[data-testid^="waits-"]')].map((el) => el.getAttribute("data-testid"))).toEqual(["waits-policy"])
    expect(container.querySelectorAll('[data-testid="erp-setup-order"] [data-done]')).toHaveLength(5)
  })

  it("u1-A-08: «Функциональность» says what works and what the first version lacks, and changes nothing", async () => {
    await show(createElement(FunctionalityPage), "ru")
    const of = (state: string) => [...container.querySelectorAll(`[data-state="${state}"]`)]
    expect(of("on").map((li) => li.textContent)).toEqual(expect.arrayContaining(["Расчёты с покупателями и поставщиками", "Склад", "Банк и касса", "Статьи движения денежных средств"]))
    expect(of("on")).toHaveLength(workingParts().length)
    // A part that works opens: its page is there.
    for (const { id, href } of workingParts()) expect(statSync(path.join("src/app/(dashboard)", href, "page.tsx")).isFile(), id).toBe(true)
    expect(of("on").map((li) => li.querySelector("a")?.getAttribute("href"))).toEqual(workingParts().map((part) => part.href))
    expect(of("later")).toHaveLength(FUNCTIONALITY.flatMap((area) => area.later).length)
    for (const section of container.querySelectorAll("section")) expect(section.textContent).toMatch(/Включено: \d+.*В первой версии нет/)
    expect(container.querySelectorAll("input, button, select, [role=switch]")).toHaveLength(0)
    expect(calls).toEqual([])
  })

  it("u1-A-23: «Параметры учёта» are links shared by the whole company, without a history", async () => {
    await show(createElement(ParametersPage))
    expect([...container.querySelectorAll('[data-testid^="erp-parameter-"]')].map((li) => li.querySelector(".font-semibold")!.textContent)).toEqual([
      "Hesablar planının tənzimlənməsi", "Alıcılar tərəfindən ödəniş müddətləri", "Təchizatçılara ödəniş etmə müddəti", "ƏDV",
    ])
    // Shared by all: the page neither asks for an organization nor offers a history.
    expect(container.querySelector("select")).toBeNull()
    expect([...container.querySelectorAll("button")]).toEqual([])
  })
})

describe("the chart of accounts", () => {
  const SUPPLIED: ChartAccount[] = parseSupply(CHART_SUPPLY).map(({ area: _area, ...account }) => ({ ...account, id: account.code, supplied: true }))
  const OWN: ChartAccount = { ...SUPPLIED.find((account) => account.code === "205.01")!, id: "own-1", code: "205.01.1", parentCode: "205.01", name: "Mərkəzi anbar", supplied: false }
  const answerWith = (accounts: ChartAccount[], mayWrite = true) => (call: Call) => call.method === "GET"
    ? { body: { success: true, data: { accounts, mayWrite } } }
    : call.method === "POST" ? { status: 201, body: { success: true, data: { account: OWN } } } : { body: { success: true, data: { id: OWN.id } } }
  const row = (code: string) => at(`[data-account="${code}"]`)
  const cells = (code: string) => [...row(code).querySelectorAll("td")].map((cell) => cell.textContent)

  it.each([
    ["az", ["Hesab kodu", "Hesabın adı", "Növ", "Miq.", "B/arx.", "Subkonto 1", "Subkonto 2", "Subkonto 3", ""], ["Mühasibat uçotunun hesablar planı", "Yarat", "Çap", "Hesabın təsviri"]],
    ["ru", ["Код счёта", "Наименование счёта", "Вид", "Кол.", "Заб.", "Субконто 1", "Субконто 2", "Субконто 3", ""], ["План счетов бухгалтерского учёта", "Создать", "Печать", "Описание счёта"]],
  ])("u1-A-31: columns, commands and links of the form, in %s", async (locale, columns, [title, create, print, description]) => {
    respond = answerWith(SUPPLIED)
    await show(createElement(ChartPage), locale)
    expect(at("h1").textContent).toBe(title)
    expect([...container.querySelectorAll("th")].map((th) => th.textContent)).toEqual(columns)
    button(create); button(print)
    const links = at('[data-testid="erp-chart-links"]')
    expect(links.querySelector('a[href="/accounting/settings/parameters/chart"]')).toBeTruthy()
    // The tables of the rules of accounts open from here (rule A-39).
    expect(links.querySelector('a[href="/accounting/settings/accounts"]')).toBeTruthy()
    expect(links.querySelector('a[href="/accounting/settings/accounts?table=settlements"]')).toBeTruthy()
    const w = words(locale).erpChart.links
    for (const name of [w.setup, w.items, w.counterparties, `${w.inDocuments} ${w.show}`]) expect(links.textContent).toContain(name)

    await press(button(`2${SUPPLIED.find((account) => account.code === "2")!.name}`))
    const kind = words(locale).erpChart.kindShort
    const subkonto = words(locale).erpChart.subkonto
    expect(cells("205.01")).toEqual(["205.01", "Anbarlarda olan mallar", kind.A, "+", "", subkonto.items, subkonto.batches, "", ""])
    await press(row("205.01"))
    const opened = at('[data-account-description="205.01"]')
    expect(opened.querySelector("h2")!.textContent).toBe(description)
    expect(opened.textContent).toContain("205 Mallar")
    // What stands outside the nine sections has its tab too, with the off-balance mark.
    await press(button(words(locale).erpChart.offBalanceTab))
    expect(cells("001")[4]).toBe("+")
    expect(cells("000").slice(0, 3)).toEqual(["000", "Köməkçi hesab", kind.AP])
  })

  it("finds an account by its code or name in any section, without the Azerbaijani letters too", async () => {
    respond = answerWith(SUPPLIED)
    await show(createElement(ChartPage))
    const shown = () => [...container.querySelectorAll("[data-account]")].map((tr) => tr.getAttribute("data-account"))
    await type("input[type=search]", "edv-nin depozit")
    expect(shown()).toEqual(["224.04", "224.04.1"])
    await type("input[type=search]", "731.1")
    expect(shown()).toEqual(["731.10"])
    await type("input[type=search]", "yoxdur belə")
    expect(container.textContent).toContain("Belə hesab yoxdur")
  })

  it("u1-A-31: «Çap» prints every account, whatever section is open", async () => {
    respond = answerWith(SUPPLIED)
    const page = { document: document.implementation.createHTMLDocument(""), focus: vi.fn(), print: vi.fn() }
    vi.stubGlobal("open", vi.fn(() => page))
    await show(createElement(ChartPage))
    await press(button("Çap"))
    expect(page.print).toHaveBeenCalledTimes(1)
    expect(page.document.querySelectorAll("tbody tr")).toHaveLength(SUPPLIED.length)
    expect([...page.document.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Hesab kodu", "Hesabın adı", "Val.", "Miq.", "B/arx.", "Növ", "Subkonto 1", "Subkonto 2", "Subkonto 3"])
  })

  it("u1-A-35: an own subaccount is added under a supplied account and may be deleted, a supplied one may not", async () => {
    respond = answerWith(SUPPLIED)
    await show(createElement(ChartPage))
    await press(button("Yarat"))
    await submit(at('[data-testid="erp-new-account"]'))
    expect(at("#erp-account-name").className).toMatch(/destructive|red/)
    expect(calls.filter((call) => call.method === "POST")).toEqual([])
    await type("#erp-account-parent", "20")
    expect(at('[data-testid="erp-new-account"]').textContent).toContain("Bu hesaba subhesab əlavə olunmur")
    await type("#erp-account-parent", "205.01")
    expect(at<HTMLInputElement>("#erp-account-suffix").value).toBe("1")
    await type("#erp-account-name", "Mərkəzi anbar")
    await submit(at('[data-testid="erp-new-account"]'))
    expect(calls.at(-1)).toMatchObject({ method: "POST", url: "/api/v1/accounting/accounts", body: { parentId: "205.01", suffix: "1", name: "Mərkəzi anbar" } })
    expect(row("205.01.1").textContent).toContain("Öz hesabınız")
    const own = at('[data-account-description="205.01.1"]')
    expect([...own.querySelectorAll("button")].map((el) => el.textContent)).toEqual(["205.01 Anbarlarda olan mallar", "Sil"])
    await press(button("Sil", own))
    await press([...document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')].find((el) => el.textContent?.trim() === "Sil")!)
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: "/api/v1/accounting/accounts/own-1" })
    expect(container.querySelector('[data-account="205.01.1"]')).toBeNull()

    await press(row("205.01"))
    expect([...at('[data-account-description="205.01"]').querySelectorAll("button")].map((el) => el.textContent)).not.toContain("Sil")
  })

  it("offers a reader nothing the server would refuse", async () => {
    respond = answerWith([...SUPPLIED, OWN], false)
    await show(createElement(ChartPage), "ru")
    await type("input[type=search]", "205.01.1")
    await press(row("205.01.1"))
    const labels = [...container.querySelectorAll("button")].map((el) => el.textContent?.trim())
    for (const label of ["Создать", "Создать субсчёт", "Удалить"]) expect(labels).not.toContain(label)
    expect(labels).toContain("Печать")
  })

  it("u1-A-24: «Настройка плана счетов» shows three settings and changes none", async () => {
    await show(createElement(ChartSetupPage), "ru")
    expect([...container.querySelectorAll('[data-testid^="erp-chart-setup-"]')].map((line) => [line.querySelector("dt")!.textContent, line.querySelector("dd > p")?.textContent ?? line.querySelector("dd")!.textContent])).toEqual([
      ["Учёт сумм НДС по приобретённым ценностям", "По контрагентам и счетам-фактурам полученным"],
      ["Учёт запасов", "По номенклатуре и партиям"],
      ["Учёт движения денежных средств", "По расчётным счетам и статьям движения денежных средств"],
    ])
    for (const control of container.querySelectorAll<HTMLInputElement>("input, select, button")) expect(control.disabled).toBe(true)
    expect(calls).toEqual([])
  })

  it("u1-A-26: stock is kept by items always, by batches, and not by warehouses", async () => {
    await show(createElement(ChartSetupPage))
    const stock = at('[data-testid="erp-chart-setup-stock"]')
    expect([...stock.querySelectorAll("li")].map((li) => [li.querySelector("label")?.textContent ?? li.textContent, li.querySelector("input")?.checked ?? "always"])).toEqual([
      ["Nomenklatura (ehtiyatların adlarına) üzrə aparılır", "always"],
      ["Partiyalar (daxil olma sənədləri) üzrə uçot aparılır", true],
      ["Anbarlara (saxlama yerlərinə) dair", false],
    ])
    const by = at<HTMLSelectElement>('[data-testid="erp-stock-warehouses-by"]')
    expect([by.disabled, [...by.options].map((option) => option.text)]).toEqual([true, ["Miqdar üzrə", "Miqdar və məbləğə dair"]])
    expect(stock.textContent).toContain("Nomenklatura üzrə və partiyalara")
  })
})

describe("«Учётная политика»", () => {
  const ACCOUNTS = parseSupply(CHART_SUPPLY).map(({ code, name }) => ({ code, name }))
  const FIRST: PolicyRecord = { id: "p1", validFrom: "2025-01", ...NEW_POLICY }
  const SEEN = "2026-12-21T10:00:00.000Z"
  let records: PolicyRecord[] = []
  let repost: { from: string; to: string } | null = null
  /** The server of these screens: a written record joins the history. */
  const server = (mayWrite = true) => (call: Call) => {
    const data = (value: unknown) => ({ body: { success: true, data: value } })
    if (call.url.endsWith("/legal-entities")) return data({ organizations: [{ id: "a", name: "LD TEST MMC" }, { id: "b", name: "LD TEST3 MMC" }], mayWrite })
    if (call.url.endsWith("/accounts")) return data({ accounts: ACCOUNTS, mayWrite })
    if (call.method === "GET") return data({ policy: { records, seen: SEEN }, mayWrite })
    const { validFrom, seen: _seen, isNew: _isNew, ...fields } = call.body as unknown as PolicyRecord & { seen: string; isNew: boolean }
    records = [{ ...fields, id: `p-${validFrom}`, validFrom }, ...records.filter((record) => record.validFrom !== validFrom)].sort((a, b) => (a.validFrom < b.validFrom ? 1 : -1))
    return data({ policy: { records, seen: SEEN }, repost })
  }
  // The rules are kept by «Cədvəl», the form with every field; what «Sadə» asks stands at the end.
  beforeEach(() => { records = [FIRST]; repost = null; nav.query = "organization=b"; window.localStorage.setItem("ld-erp-look", "sheet") })
  afterEach(() => window.localStorage.removeItem("ld-erp-look"))
  const bar = () => container.querySelector('[data-testid="erp-apply-from"]')
  const months = (testId: string) => [...at(`[data-testid="${testId}"]`).querySelectorAll("select")].map((select) => select.value)
  const pick = async (select: HTMLSelectElement, value: string) => { await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })) }) }
  const setMonth = async (testId: string, month: string) => {
    const [year, number] = month.split("-")
    await pick(at(`[data-testid="${testId}"]`).querySelectorAll("select")[0], number)
    await pick(at(`[data-testid="${testId}"]`).querySelectorAll("select")[1], year)
  }
  /** What the choice of an account offers for what is typed. */
  const offered = async (field: string, query: string) => {
    if (!document.querySelector('input[placeholder="Hesabın kodu və ya adı"]')) await press(at(field))
    const search = document.querySelector<HTMLInputElement>('input[placeholder="Hesabın kodu və ya adı"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, query)
      search.dispatchEvent(new Event("input", { bubbles: true }))
    })
    return [...search.closest(".fixed, [style*=fixed]")!.querySelectorAll("button")]
  }

  it("u1-A-17: the form has no «save»: a change raises «Apply from», and «OK» writes it with that month", async () => {
    respond = server()
    await show(createElement(PolicyPage))
    expect(calls.map((call) => call.url)).toContain("/api/v1/accounting/legal-entities/b/policy")
    expect(at("h1").textContent).toBe("Uçot siyasəti")
    expect(bar()).toBeNull()
    button("Dəyişikliklərin tarixçəsi")
    expect([...container.querySelectorAll("button")].map((el) => el.textContent?.trim())).not.toContain("Yadda saxla")

    await press(at("#erp-policy-wholesale"))
    expect(at("h1").textContent).toBe("Uçot siyasəti *")
    expect(bar()!.textContent).toContain("İlə tətbiq et:")
    // The program offers the month of the record itself; the organization is not switched and the history is not opened meanwhile.
    expect(months("erp-apply-month")).toEqual(["01", "2025"])
    expect(at<HTMLSelectElement>('[data-testid="erp-one-organization"]').disabled).toBe(true)
    expect([...container.querySelectorAll("button")].map((el) => el.textContent?.trim())).not.toContain("Dəyişikliklərin tarixçəsi")
    await press(button("Ləğv etmək"))
    expect([bar(), at("h1").textContent, at<HTMLInputElement>("#erp-policy-wholesale").checked]).toEqual([null, "Uçot siyasəti", false])

    await press(at("#erp-policy-wholesale"))
    await setMonth("erp-apply-month", "2026-03")
    await press(button("OK"))
    expect(calls.at(-1)).toMatchObject({ method: "POST", url: "/api/v1/accounting/legal-entities/b/policy", body: { ...NEW_POLICY, vatWholesale: true, validFrom: "2026-03", seen: SEEN, isNew: false } })
    expect(bar()).toBeNull()
    await press(button("Dəyişikliklərin tarixçəsi"))
    expect([...container.querySelectorAll("tr[data-month] td:first-child")].map((cell) => cell.textContent)).toEqual(["Mart 2026", "Yanvar 2025"])
  })

  it("u1-A-16#010: over posted documents the record is taken, and a window names the months to post again", async () => {
    respond = server()
    repost = { from: "2026-02", to: "2026-12" }
    records = [{ ...FIRST, vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" }]
    await show(createElement(PolicyPage), "ru")
    await press(at("#erp-policy-wholesale"))
    await press(at("#erp-policy-retail"))
    await setMonth("erp-apply-month", "2026-01")
    await press(button("OK"))
    const said = at('[data-testid="erp-repost"]').textContent!
    expect(said).toContain("Документы организации «LD TEST3 MMC» за период нужно перепровести: Февраль 2026 г. – Декабрь 2026 г.")
    expect(records.map((record) => record.validFrom)).toEqual(["2026-01", "2025-01"])
  })

  it("says that a later record still applies when the month chosen is before it", async () => {
    respond = server()
    records = [{ ...FIRST, id: "p2", validFrom: "2026-02" }, FIRST]
    await show(createElement(PolicyPage), "ru")
    await press(at("#erp-policy-wholesale"))
    expect(bar()!.textContent).not.toContain("Дальше действует")
    await setMonth("erp-apply-month", "2026-01")
    expect(bar()!.textContent).toContain("Дальше действует запись «Февраль 2026 г.»")
  })

  it("u1-A-19#010: both ways to value stock are seen, «FIFO» stands and the other cannot be chosen", async () => {
    respond = server()
    await show(createElement(PolicyPage))
    const ways = [...container.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    expect(ways.map((way) => [way.closest("label")!.textContent, way.checked, way.disabled])).toEqual([
      ["Orta üzrə— birinci versiyada mümkün deyil", false, true], ["FİFO üzrə", true, false],
    ])
  })

  it("u1-A-21: the main cost account is 721 until the accountant takes a subaccount", async () => {
    respond = server()
    await show(createElement(PolicyPage))
    expect(at("#erp-policy-cost").textContent).toBe("721 İnzibati xərclər")
    await press((await offered("#erp-policy-cost", "721.05"))[0])
    expect(at("#erp-policy-cost").textContent).toContain("721.05 ")
    await press(button("OK"))
    expect(calls.at(-1)!.body).toMatchObject({ costAccount: "721.05", validFrom: "2025-01" })
    // A section of the chart is not an account to post to.
    expect((await offered("#erp-policy-cost", "72")).map((el) => el.textContent)).not.toContain("72 İnzibati xərclər")
  })

  it("u1-A-22a: the VAT account opens with «Wholesale», is not filled in by itself, and 217.АВ stands last without a name", async () => {
    respond = server()
    await show(createElement(PolicyPage))
    const account = () => at<HTMLButtonElement>("#erp-policy-vat")
    expect([account().disabled, account().textContent]).toEqual([true, "Seçilməyib"])
    await press(at("#erp-policy-retail"))
    expect(account().disabled).toBe(true)
    await press(at("#erp-policy-wholesale"))
    expect([account().disabled, account().textContent]).toEqual([false, "Seçilməyib"])

    const list = (await offered("#erp-policy-vat", "217")).map((el) => el.textContent!)
    expect(list.slice(-2)).toEqual(["217.АВ", "217.АВ.B"])
    expect(list).toContain("217.01 Alınmış veksellər")
    await press((await offered("#erp-policy-vat", "217")).at(-2)!)
    await press(button("OK"))
    expect(calls.at(-1)!.body).toMatchObject({ vatWholesale: true, vatRetail: true, vatAccount: "217.АВ" })
    // The history does not show them.
    await press(button("Dəyişikliklərin tarixçəsi"))
    expect([...container.querySelectorAll('[data-testid="erp-settings-history"] th')].map((th) => th.textContent)).toEqual(["Tətbiq edilir", "MİE-ın qiymətləndirmə metodu", "Uçot xərclərinin əsas hesabı"])
  })

  it("u1-A-22b#010: «Retail» alone marks the form changed and leaves nothing to write it with", async () => {
    respond = server()
    await show(createElement(PolicyPage), "ru")
    await press(at("#erp-policy-retail"))
    expect(at("h1").textContent).toBe("Учётная политика *")
    expect(bar()).toBeNull()
    expect(at('[data-testid="erp-retail-alone"]').textContent).toContain("вместе с другим изменением")
    expect(at<HTMLButtonElement>("#erp-policy-vat").disabled).toBe(true)
    // Together with «Wholesale» it goes.
    await press(at("#erp-policy-wholesale"))
    expect(bar()).toBeTruthy()
    expect(container.querySelector('[data-testid="erp-retail-alone"]')).toBeNull()
  })

  it("adds a record from a new month in the history, and says when that month is taken", async () => {
    const answers = server()
    let taken = true
    respond = (call) => (call.method === "POST" && taken ? { status: 409, body: { code: "MONTH_TAKEN" } } : answers(call))
    await show(createElement(PolicyPage))
    await press(button("Dəyişikliklərin tarixçəsi"))
    await press(button("Yarat"))
    expect(calls.filter((call) => call.method === "POST")).toEqual([])
    expect(months("erp-new-record-month")).toEqual(["01", String(new Date().getUTCFullYear())])
    await setMonth("erp-new-record-month", "2026-05")
    await press(at("#erp-new-policy-wholesale"))
    await submit(at('[data-testid="erp-settings-history"]'))
    expect(at('[data-testid="field-problem"]').textContent).toBe("Bu aydan yazı artıq var. Başqa ay seçin")
    taken = false
    await submit(at('[data-testid="erp-settings-history"]'))
    expect(calls.at(-1)!.body).toMatchObject({ validFrom: "2026-05", vatWholesale: true, isNew: true })
    expect([...container.querySelectorAll("tr[data-month]")].map((row) => row.getAttribute("data-month"))).toEqual(["2026-05", "2025-01"])
  })

  it("shows a reader the policy and its history, and nothing the server would refuse", async () => {
    respond = server(false)
    await show(createElement(PolicyPage), "ru")
    for (const control of container.querySelectorAll<HTMLInputElement>("input, #erp-policy-cost, #erp-policy-vat")) expect(control.disabled).toBe(true)
    expect(container.textContent).toContain("Менять настройку может администратор.")
    await press(button("История изменений"))
    expect([...container.querySelectorAll('[data-testid="erp-settings-history"] button')].map((el) => el.textContent?.trim())).not.toContain("Создать")
  })

  it("«Sadə» asks how much of a sale is income: taking the VAT apart sets both ticks and the account it waits on, from the month a person names", async () => {
    window.localStorage.setItem("ld-erp-look", "simple")
    respond = server()
    await show(createElement(PolicyPage), "ru")
    expect(at('[data-testid="policy-vat"] h2').textContent).toBe("Продали за 118. Сколько из них ваш доход?")
    const chosen = () => ["vat-apart", "vat-inside"].map((id) => at(`[data-testid="${id}"]`).getAttribute("aria-checked"))
    expect(chosen()).toEqual(["false", "true"])
    // What is chosen already is not a change.
    await press(at('[data-testid="vat-inside"]'))
    expect(bar()).toBeNull()
    await press(at('[data-testid="vat-apart"]'))
    expect([chosen(), bar()!.textContent!.includes("С какого месяца?")]).toEqual([["true", "false"], true])
    await setMonth("erp-apply-month", "2026-12")
    await press(button("Записать"))
    expect(calls.at(-1)).toMatchObject({ method: "POST", body: { ...NEW_POLICY, vatWholesale: true, vatRetail: true, vatAccount: "217.АВ", validFrom: "2026-12", isNew: false } })
    expect(at('[data-testid="policy-before"]').textContent).toContain("С декабря 2026НДС отдельно, расходы на счёте 721")
    await press(at('[data-testid="policy-history"]'))
    expect([...container.querySelectorAll("tr[data-month]")].map((row) => row.getAttribute("data-month"))).toEqual(["2026-12", "2025-01"])
  })

  it("«Sadə» of a company that pays no VAT has nothing to take apart, and leads to the taxes", async () => {
    window.localStorage.setItem("ld-erp-look", "simple")
    const usual = server()
    respond = (call) => (call.url.endsWith("/taxes") ? { body: { success: true, data: { vat: { records: [{ id: "v", validFrom: "2025-01", vatExempt: true, advanceInvoices: "always" }] } } } } : usual(call))
    await show(createElement(PolicyPage))
    expect(container.querySelector('[data-testid="vat-apart"]')).toBeNull()
    expect(at('[data-testid="policy-vat"] a').getAttribute("href")).toBe("/accounting/settings/taxes?organization=b")
  })
})

describe("«Налоги и отчёты»", () => {
  const SEEN = { tax: "2026-12-21T10:00:00.000Z", vat: "2026-12-21T11:00:00.000Z" }
  let vat: { id: string; validFrom: string; vatExempt: boolean; advanceInvoices: "always" }[] = []
  const server = (call: Call) => {
    const data = (value: unknown) => ({ body: { success: true, data: value } })
    if (call.url.endsWith("/legal-entities")) return data({ organizations: [{ id: "a", name: "LD TEST2 MMC" }], mayWrite: true })
    if (call.method === "POST") vat = [{ id: "v3", validFrom: String(call.body!.validFrom), vatExempt: call.body!.vatExempt === true, advanceInvoices: "always" }, ...vat]
    return data({ taxSystem: { records: [{ id: "t1", validFrom: "2025-01", taxSystem: "general" }], seen: SEEN.tax }, vat: { records: vat, seen: SEEN.vat }, mayWrite: true })
  }
  beforeEach(() => {
    vat = [{ id: "v2", validFrom: "2024-01", vatExempt: false, advanceInvoices: "always" }, { id: "v1", validFrom: "2023-01", vatExempt: false, advanceInvoices: "always" }]
    respond = server
    window.localStorage.setItem("ld-erp-look", "sheet")
  })
  afterEach(() => window.localStorage.removeItem("ld-erp-look"))

  it("u1-A-09: one organization over it, two pages in the first version", async () => {
    await show(createElement(TaxesPage))
    expect(at("h1").textContent).toBe("Vergilərin və hesabatların tənzimlənməsi")
    expect([...at<HTMLSelectElement>('[data-testid="erp-one-organization"]').options].map((option) => option.text)).toEqual(["LD TEST2 MMC"])
    expect([...container.querySelectorAll('[data-testid^="erp-tax-page-"]')].map((el) => el.textContent)).toEqual(["Vergi sistemi", "ƏDV"])
  })

  it("u1-A-11: «General» is chosen, «Simplified» is seen, and nothing of the Russian form is left", async () => {
    await show(createElement(TaxesPage))
    const page = at('[data-testid="erp-tax-system"]')
    expect([...page.querySelectorAll("input")].map((input) => [input.closest("label")!.textContent, input.checked, input.disabled])).toEqual([
      ["Ümumi", true, false], ["Sadələşdirilmiş— birinci versiyada mümkün deyil", false, true],
    ])
    expect(container.textContent).not.toMatch(/gəlirlər|Ticarət yığımı/)
  })

  it("u1-A-12, u1-A-15: the exemption is off, and an advance is always registered on receipt", async () => {
    await show(createElement(TaxesPage))
    await press(at('[data-testid="erp-tax-page-vat"]'))
    const page = at('[data-testid="erp-vat"]')
    const answers = () => [...page.querySelectorAll('[role="radio"]')].map((one) => [one.querySelector("span")!.textContent, one.getAttribute("aria-checked")])
    expect(answers()).toEqual([["ƏDV ödəyirik", "true"], ["ƏDV ödəmirik", "false"]])
    expect(at('[data-testid="erp-vat-exempt"]').textContent).toContain("Təşkilat ƏDV ödəməkdən azaddır")
    expect(page.textContent).toContain("Avansa hesab-fakturaların qeydiyyat qaydası")
    expect([...page.querySelector("select")!.options].map((option) => option.text)).toEqual(["Avansın alınması zamanı hesab-fakturaları həmişə qeydiyyata almaq"])
  })

  it("u1-A-12 u1-A-13: a company says that it pays no VAT, and from which month; until it is saved nothing is changed", async () => {
    await show(createElement(TaxesPage))
    await press(at('[data-testid="erp-tax-page-vat"]'))
    expect(container.querySelector('[data-testid="erp-vat-apply"]')).toBeNull()
    await press(at('[data-testid="erp-vat-exempt"]'))
    expect(at('[data-testid="erp-vat-apply"]').textContent).toContain("Hansı aydan?")
    await press(button("Ləğv etmək"))
    expect([container.querySelector('[data-testid="erp-vat-apply"]'), at('[data-testid="erp-vat-payer"]').getAttribute("aria-checked"), calls.some((call) => call.method === "POST")]).toEqual([null, "true", false])
    await press(at('[data-testid="erp-vat-exempt"]'))
    await press(at('[data-testid="erp-vat-ok"]'))
    expect(calls.at(-1)).toMatchObject({ method: "POST", url: "/api/v1/accounting/legal-entities/a/taxes", body: { page: "vat", vatExempt: true, advanceInvoices: "always", validFrom: `${new Date().getUTCFullYear()}-01`, seen: SEEN.vat, isNew: false } })
    expect([at('[data-testid="erp-vat-exempt"]').getAttribute("aria-checked"), container.querySelector('[data-testid="erp-vat-apply"]')]).toEqual(["true", null])
  })

  it("u1-A-10: each page has its history with the month and the values, and «Create» adds a record from a new month", async () => {
    await show(createElement(TaxesPage))
    const rows = () => [...container.querySelectorAll("tr[data-month]")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent))
    await press(button("Dəyişikliklərin tarixçəsi"))
    expect(rows()).toEqual([["Yanvar 2025", "Ümumi"]])
    await press(button("Bağla"))

    await press(at('[data-testid="erp-tax-page-vat"]'))
    await press(button("Dəyişikliklərin tarixçəsi"))
    const always = "Avansın alınması zamanı hesab-fakturaları həmişə qeydiyyata almaq"
    expect([...container.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Tətbiq edilir", "Təşkilat ƏDV ödəməkdən azaddır", "Avansa hesab-fakturaların qeydiyyat qaydası"])
    expect(rows()).toEqual([["Yanvar 2024", "—", always], ["Yanvar 2023", "—", always]])
    await press(button("Yarat"))
    await submit(at('[data-testid="erp-settings-history"]'))
    const year = new Date().getUTCFullYear()
    expect(calls.at(-1)).toMatchObject({ method: "POST", url: "/api/v1/accounting/legal-entities/a/taxes", body: { page: "vat", vatExempt: false, advanceInvoices: "always", validFrom: `${year}-01`, seen: SEEN.vat, isNew: true } })
    expect(rows()[0][0]).toBe(`Yanvar ${year}`)
  })

  it("«Sadə» is one page: the VAT asked in two answers, the profit tax as it is counted, and how it was before", async () => {
    window.localStorage.setItem("ld-erp-look", "simple")
    respond = (call) => (call.url.includes("/accounting/settings?") ? { body: { success: true, data: { state: { taxes: { vatPayer: true, profitRate: "20" } } } } } : server(call))
    await show(createElement(TaxesPage), "ru")
    expect(container.querySelector('[data-testid^="erp-tax-page-"]')).toBeNull()
    expect(at('[data-testid="erp-vat-payer"]').getAttribute("aria-checked")).toBe("true")
    expect(at('[data-testid="tax-profit-now"]').textContent).toBe("20 %, программа считает его сама")
    expect(at('[data-testid="tax-before"] ul').children).toHaveLength(2)
    await press(at('[data-testid="erp-vat-exempt"]'))
    await press(at('[data-testid="erp-vat-ok"]'))
    expect(calls.at(-1)).toMatchObject({ method: "POST", body: { page: "vat", vatExempt: true, advanceInvoices: "always", seen: SEEN.vat, isNew: false } })
    expect(at('[data-testid="erp-vat-exempt"]').getAttribute("aria-checked")).toBe("true")
  })
})

describe("the organizations", () => {
  it("lists them; a reader is not offered what the server would refuse", async () => {
    respond = () => ({ body: { success: true, data: { organizations: [], mayWrite: false } } })
    await show(createElement(OrganizationsPage), "ru")
    expect(container.textContent).toContain("Организацию добавляет администратор.")
    expect(container.querySelector('a[href$="/new"]')).toBeNull()
    await act(async () => root.unmount())
    root = createRoot(container)
    respond = () => ({ body: { success: true, data: { organizations: [ORGANIZATION], mayWrite: true } } })
    await show(createElement(OrganizationsPage), "ru")
    expect(at('a[href="/accounting/settings/organizations/org-1"]').textContent).toContain("Nümunə MMC")
    expect(at('a[href$="/new"]').textContent).toContain("Добавить организацию")
  })

  it("u1-A-07: a new card fills in the names, takes an empty VÖEN and says what is wrong at the field", async () => {
    respond = () => ({ status: 201, body: { success: true, data: { organization: ORGANIZATION } } })
    await show(createElement(OrganizationPage, { params: Promise.resolve({ id: "new" }) }))
    await submit(at("form"))
    expect(at("#erp-org-shortName").getAttribute("aria-invalid")).toBe("true")
    expect(calls).toEqual([])

    await type("#erp-org-shortName", "LD TEST2 MMC")
    expect([at<HTMLInputElement>("#erp-org-fullName").value, at<HTMLInputElement>("#erp-org-name").value]).toEqual(['Məhdud məsuliyyətli cəmiyyət "LD TEST2"', "LD TEST2 MMC"])
    // A name of the person's own stays when the short one changes.
    await type("#erp-org-name", "Bizim firma")
    await type("#erp-org-shortName", "LD TEST3 MMC")
    expect([at<HTMLInputElement>("#erp-org-fullName").value, at<HTMLInputElement>("#erp-org-name").value]).toEqual(['Məhdud məsuliyyətli cəmiyyət "LD TEST3"', "Bizim firma"])

    await type("#erp-org-prefix", "L3")
    await type("#erp-org-bankName", "Kapital Bank ASC")
    await type("#erp-org-bankAccount", "AZ00LDTS00000000000000000003")
    await submit(at("form"))
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: "POST", url: "/api/v1/accounting/legal-entities", body: { shortName: "LD TEST3 MMC", name: "Bizim firma", prefix: "L3", voen: "", bankName: "Kapital Bank ASC" } })
    expect(nav.replaced).toEqual(["/accounting/settings/organizations/org-1"])
  })

  it("u1-A-05: the card has general information, addresses and print setup, and sends valuation and VAT elsewhere", async () => {
    respond = () => ({ body: { success: true, data: { organization: ORGANIZATION, signers: [], mayWrite: true } } })
    await show(createElement(OrganizationPage, { params: Promise.resolve({ id: "org-1" }) }), "ru")
    expect([...container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)).toEqual(["Общая информация", "Адреса, телефоны", "Настройка печати"])
    const inside = (panel: string) => [...at(`#erp-org-panel-${panel}`).querySelectorAll("input")].map((input) => input.id.replace("erp-org-", ""))
    expect(inside("general")).toEqual(["shortName", "name", "fullName", "voen", "prefix", "bankName", "bankAccount"])
    expect(inside("contacts")).toEqual(["address", "phone"])
    expect(at("#erp-org-panel-general").textContent).toContain("Способ оценки запасов и НДС в карточке не задаются")
    expect(at("#erp-org-panel-contacts").hidden).toBe(true)
    await press(at("#erp-org-tab-contacts"))
    expect(at("#erp-org-panel-contacts").hidden).toBe(false)
    expect(at("#erp-org-panel-general").hidden).toBe(true)
  })

  it("u1-A-06: three signatures, each with a name, a position and the day it starts, and a history", async () => {
    const first = { id: "s1", role: "director", validFrom: "2026-01-01", fullName: "Əliyev R.", position: "Direktor" }
    respond = (call) => call.method === "GET"
      ? { body: { success: true, data: { organization: ORGANIZATION, signers: [first], mayWrite: true } } }
      : { body: { success: true, data: { signers: [{ ...first, id: "s2", validFrom: "2026-06-15", fullName: "Məmmədova L." }, first] } } }
    await show(createElement(OrganizationPage, { params: Promise.resolve({ id: "org-1" }) }), "ru")
    await press(at("#erp-org-tab-print"))
    expect([...container.querySelectorAll('[data-testid^="erp-signer-"]')].map((li) => li.querySelector("p")!.textContent)).toEqual(["Руководитель", "Главный бухгалтер", "Кассир"])
    const director = at('[data-testid="erp-signer-director"]')
    expect(director.textContent).toContain("Əliyev R.")

    await press(button("Изменить", director))
    await type("#erp-signer-name-director", "Məmmədova L.")
    await type("#erp-signer-from-director", "2026-06-15")
    await submit(director.querySelector("form")!)
    expect(calls.at(-1)).toMatchObject({ method: "POST", url: "/api/v1/accounting/legal-entities/org-1/signers", body: { role: "director", validFrom: "2026-06-15", fullName: "Məmmədova L.", position: "Direktor" } })
    await press(button("История", director))
    expect(at('[data-testid="erp-signer-history-director"]').querySelectorAll("li")).toHaveLength(2)
  })
})

describe("the «Organization» filter", () => {
  it("u1-A-04: offers every organization and keeps the choice in the address", async () => {
    nav.query = "page=2"
    respond = () => ({ body: { success: true, data: { organizations: [{ id: "a", name: "LD TEST MMC" }, { id: "b", name: "LD TEST2 MMC" }], mayWrite: false } } })
    await show(createElement(LegalEntityFilter))
    expect(at("label").textContent).toContain("Təşkilat:")
    const select = at<HTMLSelectElement>("select")
    expect([...select.options].map((option) => option.text)).toEqual(["Bütün təşkilatlar", "LD TEST MMC", "LD TEST2 MMC"])
    await act(async () => { select.value = "b"; select.dispatchEvent(new Event("change", { bubbles: true })) })
    expect(nav.replaced).toEqual(["/accounting/documents?page=2&organization=b"])
  })

  it("u1-A-04: stands on every page of the books that is not one of the shared ones", () => {
    /** Pages without documents, balances or reports. A new list or report does not belong here: it shows the filter. */
    const SHARED: Record<string, string> = {
      "accounting/settings": "the menu of the settings",
      "accounting/not-reflected": "a rule of accounts is missing for the whole company or for one organization: the list names every document that waits",
      "accounting/cost": "the month the cost is kept from is one for the whole company",
      "accounting/advance-invoices": "«Təşkilat» is a field of the form itself, as in the program: the documents are made for one",
      "accounting/advance-invoices/[id]": "one of them, among the others of its month and organization",
      "accounting/currency/new": "the organization is one of the questions: whose money is paid or changed",
      "accounting/currency/[id]": "one payment of one organization, as every document",
      "accounting/landed/new": "the paper is of the organization its invoice is of",
      "accounting/landed/[id]": "one paper of one organization, as every document",
      "accounting/accountable/give": "the organization is one of the questions: whose money is given",
      "accounting/accountable/report/new": "the report is made for the organization it was opened in",
      "accounting/accountable/report/[id]": "one report of one organization, as every document",
      "accounting/month": "«Təşkilat» is a field of the form itself, as in the program: a month is closed for one",
      "accounting/month/operation/[id]": "one operation, in its month and organization",
      "accounting/month/compare": "the month compared is of one organization: it is chosen over the accounts",
      "accounting/month/open": "the month being opened is of the organization its link names",
      "accounting/month/output": "the month looked at is of one organization: it is chosen over the products",
      "accounting/month/money": "the month being closed is of one organization: it is chosen over the accounts",
      "accounting/reports/express": "«Təşkilat» is a field of the check's own head, as in the program: a month of one organization is asked about",
      "accounting/reports/forms": "«Təşkilat» is a field of the report's own head: a balance sheet is of one organization",
      "accounting/reports/books": "«Təşkilat» is a field of the report's own head: what is chosen there is formed with the rest",
      "accounting/vat": "«Təşkilat» is a field of the form itself, as in the program: a month has one document of an organization",
      "accounting/vat/[id]": "one of them, in its month and organization",
      "accounting/vat/writeoff/[id]": "one of them, of the organization of its receipt",
      "accounting/entries": "the entries of one document, opened from the document itself",
      "accounting/reports": "the questions; each report asks for the organization itself",
      "warehouse/labels": "a label belongs to an item, and the items are one list for the whole company",
      "accounting/reports/balance": "«Təşkilat» is a field of the report's own head: what is chosen there is formed with the rest",
      "accounting/reports/account": "«Təşkilat» is a field of the report's own head: what is chosen there is formed with the rest",
      "accounting/reports/card": "«Təşkilat» is a field of the report's own head: what is chosen there is formed with the rest",
      "accounting/reports/analysis": "«Təşkilat» is a field of the report's own head: what is chosen there is formed with the rest",
      "accounting/reports/subkonto": "«Təşkilat» is a field of the report's own head: what is chosen there is formed with the rest",
      "accounting/reports/journal": "the program's journal has no choice of an organization: every row names its own",
      "accounting/reports/debts": "«Təşkilat» is a field of the report's own head: what is chosen there is formed with the rest",
      "accounting/reports/money": "«Təşkilat» is a field of the report's own head: what is chosen there is formed with the rest",
      "accounting/reports/unpaid": "an invoice of the CRM belongs to the company, not to one of its organizations",
      "accounting/cash/book": "a book is of one organization: it is chosen over the sheet",
      "accounting/operations/new": "one new entry: its organization is a field of it",
      "accounting/operations/reversal": "one storno: its organization is the one of the document taken back",
      "accounting/operations/[id]": "one written operation",
      "accounting/assets/[id]": "one thing, in the organization it stands in",
      "accounting/assets/[id]/leave": "the same thing, on its way off the books",
      "accounting/bank/[way]/[id]": "one payment: its organization is a field of its head",
      "accounting/cash/[way]/[id]": "one payment: its organization is a field of its head",
      "accounting/settings/functionality": "one for the whole company",
      "accounting/settings/parameters": "one for the whole company",
      "accounting/settings/parameters/chart": "one for the whole company",
      "accounting/settings/parameters/vat": "one for the whole company",
      "accounting/settings/access": "the people of the whole company",
      "accounting/settings/ban": "a date is of one organization: it is chosen over the dates",
      "accounting/settings/money": "our bank accounts each name their organization; the terms and the articles are one for the whole company",
      "accounting/settings/opening": "the balances are of one organization and its day: it is chosen over the page itself",
      "accounting/settings/opening/[section]": "a section of them, of that organization",
      "accounting/settings/opening/document/[id]": "the address of one of its documents: it opens the section",
      "accounting/settings/opening/check": "the balances of that organization beside the previous program",
      "accounting/settings/opening/check/vat": "the sums of its VAT somebody decides on",
      "accounting/settings/opening/start": "that organization begins its work",
      "accounting/settings/accounts": "a rule is for all organizations or for one, chosen on the page itself",
      "accounting/settings/chart": "one chart for every organization",
      "accounting/settings/policy": "a form of one organization, chosen over it (OneLegalEntity)",
      "accounting/settings/taxes": "a form of one organization, chosen over it (OneLegalEntity)",
      "accounting/settings/organizations": "the organizations themselves",
      "accounting/settings/organizations/[id]": "the organization itself",
      "warehouse": "the way in, no data",
      "warehouse/returns/[kind]/[id]": "one return: its organization is the one of the invoice",
      "warehouse/production/[id]": "one report of production: its organization is a field of its head",
      "warehouse/nomenclature": "goods and services are one list for the whole company (the CRM catalog)",
      "warehouse/nomenclature/[id]": "an item, one for the whole company",
      "warehouse/nomenclature-groups": "one for the whole company",
      "warehouse/units": "one classifier for the whole company",
      "warehouse/file-load": "loads the directories shared by the whole company",
      "warehouse/warehouses": "warehouses are one list for the whole company, as in the program",
      "warehouse/warehouses/[id]": "a warehouse, one for the whole company",
      "warehouse/counterparties": "the CRM's companies, one list for the whole company",
      "warehouse/counterparties/[id]": "a company of the CRM",
      "warehouse/other-income-expenses": "one list for the whole company",
      "warehouse/cost-items": "one list for the whole company",
      "warehouse/posting": "one for the whole company",
      // A document names its organization in its own head; the list of documents shows the filter.
      "accounting/adjustments/[id]": "a document: its organization is a field of its head",
      "accounting/reconciliations/[id]": "a document: its organization is a field of its head",
      "accounting/eqaime/package": "a package is of one organization: it is chosen in the form itself",
      "warehouse/eqaime/[id]": "an incoming invoice: its organization is the one it was written to",
      "warehouse/receipts/[id]": "a document: its organization is a field of its head",
      "warehouse/sales/[id]": "a document: its organization is a field of its head",
      "warehouse/transfers/[id]": "a document: its organization is a field of its head",
      "warehouse/surpluses/[id]": "a document: its organization is a field of its head",
      "warehouse/write-offs/[id]": "a document: its organization is a field of its head",
      "warehouse/requisitions/[id]": "a document: its organization is a field of its head",
      "warehouse/opening-stock/[id]": "a document: its organization is a field of its head",
      "warehouse/stocktakings/[id]": "a document: its organization is a field of its head",
      "warehouse/prices": "one list of prices serves every organization, as «Номенклатура» does",
      "warehouse/prices/rise": "the same list: what was bought dearer",
      "warehouse/prices/change": "the same list, many at once",
      "warehouse/prices/kinds/[id]": "a kind of price of the whole company",
      "warehouse/prices/items/[id]": "the prices of one item of «Номенклатура»",
    }
    const app = path.join(process.cwd(), "src/app/(dashboard)")
    const pages = (folder: string): string[] => readdirSync(path.join(app, folder), { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? pages(`${folder}/${entry.name}`) : entry.name === "page.tsx" ? [folder] : [])
    const all = [...pages("accounting"), ...pages("warehouse")]
    expect(Object.keys(SHARED).filter((page) => !all.includes(page))).toEqual([])
    const without = all.filter((page) => !(page in SHARED) && !readFileSync(path.join(app, page, "page.tsx"), "utf8").includes("<LegalEntityFilter"))
    expect(without).toEqual([])
  })
})
