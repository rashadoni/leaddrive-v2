// @vitest-environment jsdom
/**
 * «Maliyyə parametrləri» on the real components (owner 2026-12-28, docs/mockups/finance-settings — «Давай, строй»): a place
 * of the invoice is pressed on its own sheet and what is written stands there at once; the letter is written in the letter;
 * a notice goes where it is pressed to go. The server is an invented company kept in memory (fixtures/finance-settings-company.ts).
 */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { financeSettingsCompany } from "./fixtures/finance-settings-company"

const place = vi.hoisted(() => ({ search: "" }))
const said = vi.hoisted(() => [] as { kind: string; text: string; undo?: () => void }[])
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: messages } = await import("../../messages/az.json")
  const made = new Map<string, unknown>()
  const translator = (namespace: string) => {
    if (!made.has(namespace)) made.set(namespace, actual.createTranslator({ locale: "az", messages: messages as never, namespace: namespace as never }))
    return made.get(namespace)
  }
  return { ...actual, useLocale: () => "az", useTranslations: translator }
})
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }), usePathname: () => "/finance/settings", useSearchParams: () => new URLSearchParams(place.search) }))
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { id: "u-1", organizationId: "org-1", role: "admin" } }, status: "authenticated" }) }))
vi.mock("sonner", () => {
  const say = (kind: string) => (text: string, more?: { action?: { onClick: () => void } }) => { said.push({ kind, text, undo: more?.action?.onClick }) }
  return { toast: Object.assign(say("plain"), { success: say("success"), error: say("error") }) }
})
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))

import { FinanceSettings } from "@/components/finance/settings/settings-page"

const INVOICE = "/api/v1/settings/invoice"
const NOTICES = "/api/finance/payment-orders/notification-settings"
let company: ReturnType<typeof financeSettingsCompany>
let root: Root
let box: HTMLElement
const start = (kind: "full" | "new" | "reader" = "full") => { company = financeSettingsCompany(kind) }
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  start(); said.length = 0; place.search = ""
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const answer = company.answer(init?.method ?? "GET", String(input), init?.body ? JSON.parse(String(init.body)) : undefined)
    if (!answer) throw new Error(`nobody answers ${String(input)}`)
    return new Response(JSON.stringify(answer[1]), { status: answer[0] })
  }))
  box = document.createElement("div")
  document.body.appendChild(box)
  root = createRoot(box)
})
afterEach(async () => { await act(async () => { root.unmount() }); box.remove(); vi.unstubAllGlobals() })

const wait = async (ms = 0) => { await act(async () => { for (let turn = 0; turn < 6; turn++) await new Promise((resolve) => setTimeout(resolve, turn === 0 ? ms : 0)) }) }
const show = async () => { await act(async () => { root.render(createElement(FinanceSettings)) }); await wait() }
const find = (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const text = (id: string) => (find(id)?.textContent ?? "").replace(/\s+/g, " ").trim()
const press = async (id: string | HTMLElement | null) => { const element = typeof id === "string" ? find(id) : id; expect(element, `nothing to press: ${id}`).toBeTruthy(); await act(async () => { element!.click() }); await wait() }
const type = async (id: string, value: string) => {
  const field = find(id) as HTMLInputElement
  const proto = field.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  await act(async () => { Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value); field.dispatchEvent(new Event("input", { bubbles: true })) })
}
const on = (id: string) => find(id)?.getAttribute("aria-pressed") === "true"
const sheet = () => text("settings-invoice")

describe("the invoice", () => {
  it("is changed on its own sheet: what is written stands there at once and is saved with one press", async () => {
    await show()
    expect(sheet()).toContain("Müştəri hesabı belə görür")
    expect(text("list-bank")).toBe("Bank hesabıNümunə Bank ASC, …000123")
    expect(text("list-sign")).toBe("İmza və möhürAytən Quliyeva, möhür yoxdur")
    await press("place-company")
    await type("fact-companyPhone", "+994 12 555 77 88")
    expect(text("place-company")).toContain("+994 12 555 77 88")
    expect(text("unsaved")).toBe("Hələ saxlanmayıb")
    expect(company.sent).toEqual([])
    await press("ask-save")
    // Only what was changed goes: the page never sends back what somebody else may have changed meanwhile.
    expect(company.sent).toEqual([["PUT", INVOICE, { companyPhone: "+994 12 555 77 88" }]])
    expect(said).toEqual([{ kind: "success", text: "Saxlandı, hesablar belə gedəcək", undo: undefined }])
    expect(find("unsaved")).toBeNull()
    expect(find("place-list")).not.toBeNull()
    expect(text("place-company")).toContain("+994 12 555 77 88")
  })

  it("a question about the foot of the sheet stands at its foot, the others at the top", async () => {
    await show()
    for (const [place, foot] of [["company", false], ["due", false], ["bank", true], ["note", true], ["sign", true]] as const) {
      await press(`list-${place}`)
      expect(find("ask-panel")!.className.includes("self-end"), place).toBe(foot)
      await press("ask-close")
    }
    expect(find("ask-panel")!.className).not.toContain("self-end")
  })

  it("a closed question takes its change back, and «Geri al» brings it again", async () => {
    await show()
    await press("list-note")
    await type("fact-footerNote", "Ödəniş 3 günə çatır.")
    await press("ask-close")
    expect(text("place-note")).toBe("Ödəniş təyinatında hesabın nömrəsini yazın.Dəyiş")
    expect(said[0].text).toBe("Dəyişiklik saxlanmadı")
    await act(async () => { said[0].undo!() }); await wait()
    expect(text("place-note")).toContain("Ödəniş 3 günə çatır.")
    expect(find("ask-note")).not.toBeNull()
  })

  it("the server names the number another beginning would give; the days move the due date", async () => {
    await show()
    await press("list-number")
    await type("fact-numberPrefix", "NS-")
    await wait(300)
    expect(text("place-number")).toContain("NS-2026-00001")
    expect(text("ask-number")).toContain("Başqa başlanğıcla say birdən başlayır.")
    await press("place-due")
    await press(box.querySelector<HTMLElement>('[data-choice="net30"]'))
    expect(text("place-due")).toContain("27 yanvar 2027")
    await press("ask-save")
    expect(company.sent[0][2]).toEqual({ numberPrefix: "NS-", defaultPaymentTerms: "net30" })
  })

  it("without VAT the total is another, and the rate goes to the server with the regime", async () => {
    await show()
    expect(sheet()).toContain("2 360,00 ₼")
    await press("list-vat")
    await press(box.querySelector<HTMLElement>('[data-choice="no"]'))
    expect(sheet()).toContain("2 000,00 ₼")
    await press("ask-save")
    expect(company.sent[0][2]).toEqual({ taxRegime: "no_vat", defaultTaxRate: 0 })
  })

  it("a wrong IBAN is said at its field and is not saved as if it were right", async () => {
    await show()
    await press("list-bank")
    await type("fact-bankAccount", "AZ00NMBK00000000001944000123")
    expect(text("ask-bank")).toContain("Bu IBAN düz deyil, rəqəmləri yoxlayın")
  })

  it("a colour is saved by one press; refused — the old one comes back, in words", async () => {
    await show()
    await press("color-sea")
    expect(company.sent).toEqual([["PUT", INVOICE, { accentColor: "sea" }]])
    expect(on("color-sea")).toBe(true)
    company.refuse = { status: 403, code: "FORBIDDEN" }
    await press("color-wine")
    expect([on("color-wine"), on("color-sea")]).toEqual([false, true])
    expect(said.at(-1)).toMatchObject({ kind: "error" })
    expect(said.at(-1)!.text).not.toMatch(/FORBIDDEN|[a-z]+_[a-z]+/)
  })

  it("payment by card says what is missing, and why the bank refused", async () => {
    await show()
    await press("list-card")
    await press("card-on")
    expect(text("card-problem")).toBe("Bankın verdiyi giriş və parolu yazın.")
    expect(company.sent).toEqual([])
    await type("card-login", "numune"); await type("card-password", "x")
    company.refuse = { status: 422, code: "INVALID_CREDENTIALS" }
    await press("card-on")
    expect(text("card-problem")).toBe("Bank bu girişi və ya parolu qəbul etmədi.")
    await press("card-on")
    expect(company.sent.at(-1)![2]).toEqual({ login: "numune", password: "x", isTestMode: false, isActive: true })
    expect(said.at(-1)!.text).toBe("Yandırıldı, müştəri kartla ödəyə bilər")
    expect(sheet()).toContain("Kartla ödə")
  })
})

describe("a new company", () => {
  it("answers three questions and has an invoice; pressed too early, it is told what is missing", async () => {
    start("new")
    await show()
    expect(sheet()).toContain("Gəlin birinci hesabınızı hazırlayaq")
    expect(text("first-voen")).toContain("3 sualdan 1-ci")
    expect(find("settings-elsewhere")).toBeNull()
    await press("first-next")
    expect(text("first-need")).toContain("VÖEN-in 10 rəqəmini yazın")
    await type("fact-companyVoen", "1701234561")
    await press("tax-find")
    expect(text("place-company")).toContain("«Nümunə Servis» MMC")
    expect(text("first-voen")).toContain("Vergidə belə yazılıb: «Nümunə Servis» MMC, Bakı şəhəri, Nümunə küçəsi 14.")
    await press("first-next")
    await type("fact-bankAccount", "AZ02NMBK00000000001944000123"); await type("fact-bankName", "Nümunə Bank ASC")
    await press("first-next")
    expect(text("first-vat")).toContain("3 sualdan 3-cü")
    expect(text("first-vat")).toContain("Vergi xidmətinə görə, ƏDV ödəyirsiniz.")
    await press(box.querySelector<HTMLElement>('[data-choice="yes"]'))
    await press("first-next")
    expect(text("first-ready")).toContain("Hazırdır, hesab yaza bilərsiniz")
    expect(find("first-write")!.getAttribute("href")).toBe("/invoices/create")
    expect(company.sent.filter(([method]) => method === "PUT").map(([, , body]) => Object.keys(body as object).sort())).toEqual([
      ["companyAddress", "companyName", "companyVoen", "signerName", "signerTitle"], ["bankAccount", "bankName"], ["defaultTaxRate", "taxRegime"],
    ])
  })
})

describe("the letter", () => {
  it("stands filled as the customer gets it, and goes to the person who pressed", async () => {
    place.search = "tab=letter"
    await show()
    expect(text("settings-letter")).toContain("«Nümunə Servis» MMC sizə INV-2026-00141 nömrəli hesabı göndərir. Məbləğ: 2 360,00 ₼, son ödəniş günü: 12 yanvar 2027.")
    expect(text("letter-from")).toBe("Məktub bu ünvandan gedir: info@numune-servis.example")
    await press("letter-self")
    const [method, path, body] = company.sent[0]
    expect([method, path]).toEqual(["POST", `${INVOICE}/trial-letter`])
    expect(body).toMatchObject({ language: "az", text: expect.stringContaining("{{company}} sizə {{number}}") })
    expect(said[0].text).toBe("Sınaq məktubu göndərildi: aytan@numune-servis.example")
    company.refuse = { status: 422, code: "MAIL_NOT_CONNECTED" }
    await press("letter-self")
    expect(said[1].text).toBe("Məktub getmədi: göndərmək üçün ünvan yoxdur.")
  })

  it("an own text can be given back for the ready one", async () => {
    company.data.letters.az = { text: "Salam! Hesab {{number}}.", own: true }
    place.search = "tab=letter"
    await show()
    expect(text("settings-letter")).toContain("Salam! Hesab INV-2026-00141.")
    await press("letter-ready")
    await press("letter-save")
    expect(company.sent).toEqual([["PUT", INVOICE, { letters: { az: "" } }]])
    expect(find("letter-ready")).toBeNull()
  })
})

describe("the notices", () => {
  beforeEach(() => { place.search = "tab=notices" })

  it("a press is saved at once and alone; the preview says the real words", async () => {
    await show()
    expect(text("notice-preview")).toContain("Gecikmiş hesab-fakturalar: 2, cəmi 4 130 AZN")
    await press("notice-billPayments-inApp")
    expect(company.sent).toEqual([["PUT", NOTICES, { billPayments: { enabled: false, channels: [] } }]])
    expect(on("notice-billPayments-inApp")).toBe(false)
    expect(text("notice-preview")).toContain("«Rəngli Çap» MMC")
    company.refuse = { status: 403, code: "FORBIDDEN" }
    await press("notice-overdue-inApp")
    expect(on("notice-overdue-inApp")).toBe(true)
    expect(said.at(-1)!.kind).toBe("error")
    await press(box.querySelector<HTMLElement>('[data-choice="3"]'))
    expect(company.sent.at(-1)![2]).toEqual({ advance: { daysBeforeDeadline: 3 } })
    expect(text("notice-preview")).toContain("(3 gün)")
  })

  it("Telegram: the bot is added to the group, the group is pressed by its name, and nothing is copied", async () => {
    await show()
    // The stored choice says Telegram, but nothing goes there yet, and the button does not pretend.
    expect(on("notice-overdue-telegram")).toBe(false)
    await press("notice-overdue-telegram")
    expect(text("telegram-card")).toContain("@numune_servis_bot")
    expect(find("telegram-waiting")).not.toBeNull()
    expect(company.sent).toEqual([])
    company.addToGroup()
    await wait(4100)
    expect(text("telegram-group")).toBe("Nümunə maliyyəƏlavə edən: @aytanBura göndər")
    await press("telegram-take")
    expect(company.sent).toEqual([["POST", "/api/finance/settings/telegram", { group: "g1" }]])
    expect(text("telegram-card")).toContain("Mesajlar «Nümunə maliyyə» qrupuna gedir.")
    expect(on("notice-overdue-telegram")).toBe(true)
    await press("telegram-off")
    expect(company.sent.at(-1)![2]).toEqual({ group: null })
    expect(text("telegram-card")).toContain("Telegram-ı qoşun")
  }, 15_000)

  it("a company without a bot is asked for its key, and an empty one is said", async () => {
    company.data.telegram.bot = null
    await show()
    await press("telegram-connect")
    await press("telegram-bot-connect")
    expect(text("telegram-problem")).toBe("Botun açarını yapışdırın.")
    await type("telegram-token", "123:abc")
    company.refuse = { status: 409, code: "CUSTOMER_CHAT_BOT" }
    await press("telegram-bot-connect")
    expect(text("telegram-problem")).toBe("Bu bot müştərilərlə yazışır. Başqa bot yaradın.")
    await press("telegram-bot-connect")
    expect(text("telegram-card")).toContain("@numune_servis_bot")
  })

  it("letters go nowhere until there is an address: the button leads to the field", async () => {
    await show()
    await press("notice-overdue-email")
    expect(document.activeElement).toBe(find("notice-email"))
    expect(on("notice-overdue-email")).toBe(false)
    await type("notice-email", "maliyye@numune-servis.example")
    await press("notice-email-save")
    expect(company.sent.at(-1)![2]).toEqual({ recipientEmail: "maliyye@numune-servis.example" })
    expect(on("notice-overdue-email")).toBe(true)
  })
})

describe("who may not change", () => {
  it("sees how everything stands and is offered no press", async () => {
    start("reader")
    await show()
    expect(sheet()).toContain("Bunları yalnız administrator dəyişir.")
    expect(sheet()).toContain("«Nümunə Servis» MMC")
    expect(box.querySelectorAll('[data-testid^="place-"]:not([data-testid="place-list"]), [data-testid^="color-"]')).toHaveLength(0)
    expect(find("elsewhere-mail")).toBeNull()
    await press("tab-letter")
    expect(find("letter-save")).toBeNull()
    await press("tab-notices")
    expect((find("notice-overdue-inApp") as HTMLButtonElement).disabled).toBe(true)
    expect(find("telegram-connect")).toBeNull()
    expect(company.sent).toEqual([])
  })
})
