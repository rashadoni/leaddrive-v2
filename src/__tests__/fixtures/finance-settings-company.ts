/**
 * An invented company behind «Maliyyə parametrləri», answering as the server does (docs/mockups/finance-settings): what a
 * test or a look in the browser presses is kept, and the next reading shows it.
 */
import type { FinanceSettingsData } from "@/lib/finance/settings-screen"
import { READY_LETTER } from "@/lib/invoices/letter"
import { sheetHex, type SheetColor } from "@/lib/invoices/look"

const EMPTY_SELLER = { name: "", voen: "", address: "", phone: "", email: "", bank: "", account: "", bankCode: "", bankSwift: "", bankVoen: "", bankCorr: "", signer: "", signerTitle: "", logo: "", color: sheetHex(null), terms: "", footer: "" }
const ready = (language: "az" | "ru" | "en") => ({ text: READY_LETTER[language], own: false })

export function financeSettingsCompany(kind: "full" | "new" | "reader" = "full") {
  const data: FinanceSettingsData = {
    today: "2026-12-28", language: "az", empty: kind === "new", may: { invoice: kind !== "reader", notices: kind !== "reader" },
    invoice: {
      organization: "Nümunə Servis", color: "orange", prefix: "INV-", number: "INV-2026-00141", terms: "net15", currency: "AZN",
      seller: kind === "new" ? { ...EMPTY_SELLER } : {
        ...EMPTY_SELLER, name: "«Nümunə Servis» MMC", voen: "1701234561", address: "Bakı şəhəri, Nümunə küçəsi 14", phone: "+994 12 555 01 10", email: "info@numune-servis.example",
        bank: "Nümunə Bank ASC", account: "AZ02NMBK00000000001944000123", bankCode: "505999", bankSwift: "NMBKAZ22", signer: "Aytən Quliyeva", signerTitle: "Direktor", footer: "Ödəniş təyinatında hesabın nömrəsini yazın.",
      },
      vat: kind === "new" ? { payer: null, rate: 18, regime: null } : { payer: true, rate: 18, regime: "vat" },
      pictures: { signature: "", stamp: "", actSignature: "", hasStamp: false }, act: { name: "", title: "" },
    },
    letters: { az: ready("az"), ru: ready("ru"), en: ready("en") },
    mail: { address: "info@numune-servis.example", via: "domain" },
    card: { connected: false, active: false, test: false, login: "" },
    notices: { rows: { overdue: ["inApp", "telegram"], advance: ["inApp", "telegram"], paymentOrders: ["inApp", "telegram"], billPayments: ["inApp"] }, days: 7, email: "" },
    telegram: { state: "none", bot: "numune_servis_bot", group: null, groups: [] },
    elsewhere: { reminders: { on: true, days: [-3, 3, 14], whatsapp: false }, consent: 5000, mail: "verified" },
  }
  const sent: Array<[string, string, unknown]> = []
  /** What a test may turn: the next request is refused so; the bot is added to a group. */
  const world = { data, sent, refuse: null as null | { status: number; code: string }, vatPayer: true as boolean | null }

  const invoice = (body: Record<string, unknown>) => {
    const { invoice: own, letters } = data
    const seller: Record<string, unknown> = own.seller as unknown as Record<string, unknown>
    const names: Record<string, string> = { companyName: "name", companyVoen: "voen", companyAddress: "address", companyPhone: "phone", companyEmail: "email", companyLogoUrl: "logo", bankName: "bank", bankAccount: "account", bankCode: "bankCode", bankSwift: "bankSwift", bankVoen: "bankVoen", bankCorrAccount: "bankCorr", signerName: "signer", signerTitle: "signerTitle", footerNote: "footer", termsAndConditions: "terms" }
    for (const [key, value] of Object.entries(body)) {
      if (names[key]) seller[names[key]] = value
      else if (key === "accentColor") { own.color = value as SheetColor; own.seller.color = sheetHex(value) }
      else if (key === "numberPrefix") { own.prefix = String(value); own.number = numberFor(String(value)) }
      else if (key === "defaultPaymentTerms") own.terms = String(value)
      else if (key === "defaultCurrency") own.currency = String(value)
      else if (key === "taxRegime") own.vat = { ...own.vat, regime: value as "vat", payer: value === "vat" }
      else if (key === "companyStampUrl") { own.pictures.stamp = String(value); own.pictures.hasStamp = !!value }
      else if (key === "signerSignatureUrl") own.pictures.signature = String(value)
      else if (key === "actSignerSignatureUrl") own.pictures.actSignature = String(value)
      else if (key === "actSignerName") own.act.name = String(value)
      else if (key === "actSignerTitle") own.act.title = String(value)
      else if (key === "letters") for (const [language, text] of Object.entries(value as Record<"az" | "ru" | "en", string>)) letters[language as "az"] = text ? { text, own: true } : ready(language as "az")
    }
    data.empty = false
  }
  const numberFor = (prefix: string) => (prefix.replace(/-$/, "") === "INV" ? "INV-2026-00141" : `${prefix.replace(/-$/, "")}-2026-00001`)

  const answer = (method: string, address: string, body?: Record<string, unknown>): [number, unknown] | null => {
    const url = new URL(address, "http://x")
    if (method !== "GET") sent.push([method, url.pathname, body])
    if (method !== "GET" && world.refuse) { const { status, code } = world.refuse; world.refuse = null; return [status, { error: code, code }] }
    const fresh = (value: unknown): [number, unknown] => [200, { data: structuredClone(value) }]
    switch (`${method} ${url.pathname}`) {
      case "GET /api/finance/settings": return fresh(data)
      case "GET /api/finance/settings/number": return fresh({ number: numberFor(url.searchParams.get("prefix") ?? "") })
      case "PUT /api/v1/settings/invoice": invoice(body!); return fresh({})
      case "POST /api/v1/settings/invoice/trial-letter": return fresh({ to: "aytan@numune-servis.example" })
      case "POST /api/v1/settings/setup-helper/taxpayer": return fresh({ voen: body!.voen, name: "«Nümunə Servis» MMC", address: "Bakı şəhəri, Nümunə küçəsi 14", director: "Aytən Quliyeva", vatPayer: world.vatPayer })
      case "PUT /api/v1/settings/online-payment": data.card = { connected: true, active: body!.isActive === true, test: body!.isTestMode === true, login: String(body!.login) }; return fresh({})
      case "PUT /api/finance/payment-orders/notification-settings": {
        for (const row of ["overdue", "advance", "paymentOrders", "billPayments"] as const) {
          const change = body![row] as { enabled?: boolean; channels?: FinanceSettingsData["notices"]["rows"]["overdue"]; daysBeforeDeadline?: number } | undefined
          if (change?.channels) data.notices.rows[row] = change.enabled === false ? [] : change.channels
          if (change?.daysBeforeDeadline) data.notices.days = change.daysBeforeDeadline
        }
        if (typeof body!.recipientEmail === "string") data.notices.email = body!.recipientEmail
        return fresh({})
      }
      case "POST /api/finance/payment-orders/notification-settings/test": return fresh({ sent: true })
      case "PUT /api/v1/settings/telegram-bot": data.telegram.bot = "numune_servis_bot"; return fresh({})
      case "GET /api/finance/settings/telegram": return fresh(data.telegram)
      case "POST /api/finance/settings/telegram": data.telegram = { ...data.telegram, state: "connected", group: data.telegram.groups.find((group) => group.id === body!.group)!.title }; return fresh(data.telegram)
      case "DELETE /api/finance/settings/telegram": data.telegram = { ...data.telegram, state: "none", group: null }; return fresh(data.telegram)
    }
    return null
  }
  return Object.assign(world, { answer, addToGroup: () => { data.telegram.groups = [{ id: "g1", title: "Nümunə maliyyə", addedBy: "@aytan" }] } })
}
