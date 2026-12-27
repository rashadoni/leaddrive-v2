// @vitest-environment jsdom
/** «Fondlar» (owner 2026-12-14): the total names each currency — there are no exchange rates — and no warning about money CRM does not know. */
import { act, createElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

vi.mock("next-intl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl")>()
  const { default: az } = await import("../../messages/az.json")
  const translators = new Map<string, unknown>()
  return { ...actual, useLocale: () => "az", useTranslations: (namespace: string) => { if (!translators.has(namespace)) translators.set(namespace, actual.createTranslator({ locale: "az", messages: az as never, namespace: namespace as never })); return translators.get(namespace) } }
})
vi.mock("@/lib/finance/hooks", () => {
  const idle = () => ({ mutate: vi.fn(), isPending: false })
  return {
    useFunds: () => ({ isLoading: false, data: [{ id: "f-1", name: "Tax", currency: "AZN", currentBalance: 30000, isActive: true, createdAt: "" }, { id: "f-2", name: "Travel", currency: "USD", currentBalance: 500, isActive: true, createdAt: "" }] }),
    useFinanceAccess: () => ({ canWrite: true, canDelete: true }), useFundBalanceSource: () => ({ data: { available: false, source: "crm" } }),
    useSetFundBalanceSource: idle, useCreateFund: idle, useDeleteFund: idle, useCreateFundTransaction: idle, useCreateFundRule: idle, useDeleteFundRule: idle,
    useFundTransactions: () => ({ data: [] }), useFundRules: () => ({ data: [] }), FinanceApiError: class extends Error {},
  }
})
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { organizationId: "org-1", role: "admin" } }, status: "authenticated" }) }))

import { FundManager } from "@/components/finance/fund-manager"

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: { defaultCurrency: "AZN" } }), { status: 200 })))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => { await act(async () => { root.unmount() }); container.remove(); vi.unstubAllGlobals() })

it("manats and dollars of the funds are never one sum", async () => {
  await act(async () => { root.render(createElement(FundManager)) })
  await act(async () => {})
  const text = container.textContent ?? ""
  expect(text).not.toContain("30,500")
  expect(text).toMatch(/30[,\s ]000[^+]*\+[^+]*500/)
  expect(text).not.toMatch(/\d+\s?%/)
})
