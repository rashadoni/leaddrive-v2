// @vitest-environment jsdom
/** ERP cards 008 and 009: «Главное → Настройки» as a person sees it, on the real components. The API is `fetch`. */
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
import OrganizationsPage from "@/app/(dashboard)/accounting/settings/organizations/page"
import OrganizationPage from "@/app/(dashboard)/accounting/settings/organizations/[id]/page"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { parseSupply, type ChartAccount } from "@/lib/erp/chart"
import { CHART_SUPPLY } from "@/lib/erp/chart-supply"
import { FUNCTIONALITY } from "@/lib/erp/functionality"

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
    expect(names("settings").sort()).toEqual(["chart", "functionality", "organizations", "policy", "taxes"])
    expect(names("start")).toEqual(["opening"])
    expect(names("administration")).toEqual(["parameters", "posting"])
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

  it("u1-A-08: «Функциональность» says what works and what the first version lacks, and changes nothing", async () => {
    await show(createElement(FunctionalityPage), "ru")
    const of = (state: string) => [...container.querySelectorAll(`[data-state="${state}"]`)]
    expect(of("on").map((li) => li.textContent)).toEqual([
      "Расчёты с покупателями и поставщикамиВключено", "СкладВключено", "Банк и кассаВключено", "Статьи движения денежных средствВключено",
    ])
    expect(of("later")).toHaveLength(FUNCTIONALITY.flatMap((area) => area.later).length)
    for (const li of of("later")) expect(li.textContent).toMatch(/в первой версии нет$/)
    expect(container.querySelectorAll("input, button, select, [role=switch]")).toHaveLength(0)
    expect(calls).toEqual([])
  })

  it("u1-A-23: «Параметры учёта» are three links, shared by the whole company, without a history", async () => {
    await show(createElement(ParametersPage))
    expect([...container.querySelectorAll('[data-testid^="erp-parameter-"]')].map((li) => li.querySelector(".font-semibold")!.textContent)).toEqual([
      "Hesablar planının tənzimlənməsi", "Alıcılar tərəfindən ödəniş müddətləri", "Təchizatçılara ödəniş etmə müddəti",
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
      "accounting": "the way in, no data",
      "accounting/settings": "the menu of the settings",
      "accounting/settings/functionality": "one for the whole company",
      "accounting/settings/parameters": "one for the whole company",
      "accounting/settings/parameters/chart": "one for the whole company",
      "accounting/settings/chart": "one chart for every organization",
      "accounting/settings/organizations": "the organizations themselves",
      "accounting/settings/organizations/[id]": "the organization itself",
      "warehouse": "the way in, no data",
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
