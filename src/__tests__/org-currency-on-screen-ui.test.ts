// @vitest-environment jsdom
/**
 * An amount whose record names no currency is shown in the organisation's currency.
 *
 * Owner, 2026-12-15, on the demo tenant: leads and the forecast showed «$42,000» for a company that works in
 * manats — «лучше чтоб была национальная валюта». The shared formatters fell back to `DEFAULT_CURRENCY`, which
 * the browser build inlines as "USD" (the deploy never sets NEXT_PUBLIC_DEFAULT_CURRENCY). The organisation's
 * currency now comes with the document (root layout → Providers) and is remembered before any page renders.
 *
 * The real `Providers` — next-auth's real `SessionProvider` under it — and the real leads page; the server is
 * `fetch`. This file runs with NEXT_PUBLIC_DEFAULT_CURRENCY unset, exactly like the browser.
 */
import { act, createElement, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { readFileSync } from "node:fs"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Messages = { [key: string]: string | Messages }
const az = JSON.parse(readFileSync("messages/az.json", "utf8")) as Messages

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), useSearchParams: () => new URLSearchParams() }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}))
vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const translate = (namespace: string) => actual.createTranslator({ locale: "az", messages: az as never, namespace: (namespace || undefined) as never, onError: () => {} })
  const translators = new Map<string, ReturnType<typeof translate>>()
  return {
    useTranslations: (namespace = "") => {
      if (!translators.has(namespace)) translators.set(namespace, translate(namespace))
      return translators.get(namespace)!
    },
    useLocale: () => "az",
  }
})
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() } }))
vi.mock("@/components/tour/tour-provider", () => ({ useAutoTour: () => {} }))
vi.mock("@/components/tour/tour-replay-button", () => ({ TourReplayButton: () => null }))
vi.mock("@/components/help/help-button", () => ({ HelpButton: () => null }))
vi.mock("@/components/did-you-know", () => ({ DidYouKnow: () => null }))
vi.mock("@/components/info-hint", () => ({ InfoHint: () => null }))
vi.mock("@/components/leads/leads-analytics", () => ({ LeadsAnalytics: () => null }))
vi.mock("@/components/leads/late-callbacks-panel", () => ({ LateCallbacksPanel: () => null }))
vi.mock("@/components/leads/lead-browser-call-action", () => ({ LeadBrowserCallAction: () => null }))
vi.mock("@/components/voice-call-queues/voice-call-queue-preview", () => ({ VoiceCallQueuePreview: () => null }))
vi.mock("@/components/lead-convert-dialog", () => ({ LeadConvertDialog: () => null }))
vi.mock("@/components/companies/company-picker", () => ({ CompanyPicker: () => null }))

import { Providers } from "@/components/providers"
import LeadsPage from "@/app/(dashboard)/leads/page"
import { DEFAULT_CURRENCY, getCurrencySymbol, rememberOrgCurrency } from "@/lib/currency"
import { fmtAmount, fmtCurrencyCompact } from "@/lib/utils"
import { resetOrgDefaultCurrencyCache, useOrgDefaultCurrency } from "@/lib/use-org-default-currency"

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const SESSION = {
  expires: "2099-01-01T00:00:00.000Z",
  iat: 1,
  user: { id: "u-1", email: "u-1@example.invalid", name: "Sevda", role: "sales", organizationId: "org-1" },
}

const LEAD = {
  id: "l1", contactName: "Aygün Əliyeva", companyName: "Alfa MMC", companyId: null, company: null, email: null, phone: "+994501112233",
  source: "referral", brand: null, category: "vip", status: "new", priority: "high", score: 64, scoreDetails: {}, estimatedValue: 42000,
  pipelineId: null, assignedTo: "u-1", assignedToName: "Sevda", createdAt: "2026-11-20T08:00:00.000Z", customFields: {},
}

let container: HTMLDivElement
let root: Root
let requests: string[]
/** What GET /api/v1/organization/default-currency answers. */
let serverCurrency: string

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } })
const flush = async () => { for (let i = 0; i < 12; i++) await act(async () => { await Promise.resolve() }) }
const render = async (orgCurrency: string | null, children: ReactNode) => {
  await act(async () => {
    root.render(createElement(Providers, { session: SESSION as never, orgCurrency }, children))
  })
  await flush()
}
const text = () => container.textContent?.replace(/\s+/g, " ").trim() ?? ""

/** What a page shows for amounts without a currency of their own, and what forms start in. */
function Amounts() {
  const formCurrency = useOrgDefaultCurrency()
  return createElement("p", null, `${fmtAmount(42000)} | ${fmtCurrencyCompact(1_500_000)} | ${getCurrencySymbol()} | form:${formCurrency ?? "-"}`)
}

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  requests = []
  serverCurrency = "AZN"
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    requests.push(url)
    if (url === "/api/v1/organization/default-currency") return json({ success: true, data: { defaultCurrency: serverCurrency } })
    if (url === "/api/v1/leads/own-fields") return json({ success: true, data: { fields: [], editable: true, mayChangeLocked: false, mayDefine: false } })
    if (url.startsWith("/api/v1/leads?")) return json({ success: true, data: { leads: [LEAD], total: 1 } })
    if (url.startsWith("/api/auth/session")) return json(SESSION)
    return json({ success: true, data: [] })
  }))
})

afterEach(async () => {
  await act(async () => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
  rememberOrgCurrency(null)
  resetOrgDefaultCurrencyCache()
})

describe("an amount without a currency of its own", () => {
  it("is in the build's dollar without this change — the browser build never names a currency", () => {
    expect(DEFAULT_CURRENCY).toBe("USD")
    expect(getCurrencySymbol()).toBe("$")
  })

  it("is shown in the organisation's currency that came with the page, from the first frame and without asking", async () => {
    await render("AZN", createElement(Amounts))
    expect(text()).toBe("42,000 ₼ | 1.5M ₼ | ₼ | form:AZN")
    // The forms' own request is not made either: the answer is already here.
    expect(requests.filter((url) => url.includes("default-currency"))).toEqual([])
  })

  it("follows the organisation's own answer when the page came without one (the read failed)", async () => {
    serverCurrency = "EUR"
    await render(null, createElement(Amounts))
    expect(requests.filter((url) => url.includes("default-currency"))).toEqual(["/api/v1/organization/default-currency"])
    expect(text()).toBe("42,000 € | 1.5M € | € | form:EUR")
  })

  it("keeps a currency the record names", async () => {
    await render("AZN", createElement(Amounts))
    expect(getCurrencySymbol("USD")).toBe("$")
    expect(fmtAmount(10, "EUR")).toBe("10 €")
  })

  it("is not taken from a code that is not a currency", () => {
    rememberOrgCurrency("manat")
    expect(getCurrencySymbol()).toBe("$")
  })
})

describe("the leads board", () => {
  it("shows a lead's value in manats, not «$42,000»", async () => {
    await render("AZN", createElement(LeadsPage))
    expect(text()).toContain("Aygün Əliyeva")
    expect(text()).toContain("42,000 ₼")
    expect(text()).not.toMatch(/\$\s?42/)
  })
})
