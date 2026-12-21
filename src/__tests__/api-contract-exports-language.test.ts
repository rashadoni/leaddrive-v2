/**
 * The two Excel files of the contracts module speak the language of the person exporting.
 *
 * Both files used to be English whatever the interface language was, and wrote the type, the
 * status and the severity as codes («service_agreement», «pending_approval», «critical»).
 * These cases read the file the route really returns (a real workbook, not a mocked one) and
 * look at what an accountant would see: the sheet tabs, the heading row and the cells.
 *
 * The expected words are taken from the message catalog, not retyped: the file must say what
 * the list and the analytics page say, whatever those words are tomorrow.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest, NextResponse } from "next/server"
import ExcelJS from "exceljs"
import ru from "../../messages/ru.json"
import az from "../../messages/az.json"
import en from "../../messages/en.json"

vi.mock("@/lib/api-auth", () => ({
  requireAuth: vi.fn(),
  isAuthError: vi.fn((v) => v instanceof NextResponse),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: { contract: { findMany: vi.fn() } },
}))

vi.mock("@/lib/contract-lifecycle/analytics", () => ({
  computeContractAnalytics: vi.fn(),
}))

import { GET as exportContracts } from "@/app/api/v1/contracts/export/route"
import { GET as exportAnalytics } from "@/app/api/v1/contract-analytics/export/route"
import { requireAuth } from "@/lib/api-auth"
import { prisma } from "@/lib/prisma"
import { computeContractAnalytics } from "@/lib/contract-lifecycle/analytics"

const CATALOGS = { ru, az, en } as const
type Lang = keyof typeof CATALOGS

function request(path: string, cookieLang?: Lang): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method: "GET",
    headers: cookieLang ? { cookie: `NEXT_LOCALE=${cookieLang}` } : {},
  })
}

async function workbookOf(res: Response): Promise<ExcelJS.Workbook> {
  expect(res.status).toBe(200)
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await res.arrayBuffer())
  return wb
}

/** The cells of one row as text, without the empty slot ExcelJS keeps at index 0. */
function rowText(ws: ExcelJS.Worksheet, row: number): string[] {
  const values = ws.getRow(row).values as unknown[]
  return values.slice(1).map((v) => (v == null ? "" : String(v)))
}

function everyCell(wb: ExcelJS.Workbook): string[] {
  const cells: string[] = []
  for (const ws of wb.worksheets) {
    ws.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.value ?? ""))))
  }
  return cells
}

const contracts = [
  {
    id: "c-1", contractNumber: "2026-14", title: "Обслуживание офиса",
    company: { name: "«Nümunə» MMC" }, contact: null,
    type: "service_agreement", status: "active",
    valueAmount: { toNumber: () => 12000 }, currency: "AZN",
    startDate: new Date("2026-01-01"), endDate: new Date("2026-12-31"),
    tags: [{ name: "Важный" }],
  },
  {
    id: "c-2", contractNumber: "2026-15", title: "Аренда квартиры",
    company: null, contact: { fullName: "Əli Məmmədov" },
    type: "lease", status: "pending_approval",
    valueAmount: null, currency: "AZN", startDate: null, endDate: null, tags: [],
  },
  {
    id: "c-3", contractNumber: "2026-16", title: "Свой вид",
    company: { name: "Acme" }, contact: null,
    type: "barter", status: "draft",
    valueAmount: null, currency: "USD", startDate: null, endDate: null, tags: [],
  },
]

const analytics = {
  summary: {
    liveCount: 5, totalValue: "125000.00", mrr: 10416.67,
    byCurrency: [
      { currency: "AZN", total: "90000.00", mrr: "7500.00" },
      { currency: "USD", total: "35000.00", mrr: "2916.67" },
    ],
    avgCycleTimeDays: 14, renewalRate: 80, expiringSoon: 2, openDeviations: 1, renewedCount: 4, expiredCount: 1,
  },
  byType: [
    {
      type: "service_agreement", count: 3, totalValue: "93500.00",
      values: [{ currency: "AZN", amount: "90000.00" }, { currency: "USD", amount: "3500.00" }],
    },
    { type: "unknown", count: 1, totalValue: "100.00", values: [{ currency: "AZN", amount: "100.00" }] },
  ],
  cohorts: [{ period: "2026-Q3", count: 2, value: 60000, values: [{ currency: "AZN", amount: "60000.00" }] }],
  approvalFlow: [
    { status: "pending_approval", count: 3 },
    { status: "active", count: 2 },
  ],
  deviationRisk: [
    { severity: "critical", count: 1 },
    { severity: "warning", count: 0 },
    { severity: "info", count: 0 },
  ],
  generatedAt: "2026-06-08T10:00:00.000Z",
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1", userId: "user-1" } as never)
  vi.mocked((prisma as unknown as { contract: { findMany: ReturnType<typeof vi.fn> } }).contract.findMany).mockResolvedValue(contracts)
  vi.mocked(computeContractAnalytics).mockResolvedValue(analytics as never)
})

describe("the contracts list as an Excel file", () => {
  it("asks for the export right, not the right to read", async () => {
    await exportContracts(request("/api/v1/contracts/export"))
    const [, scope, action] = vi.mocked(requireAuth).mock.calls[0]
    expect(scope).toBe("contracts")
    expect(action).toBe("export")
  })

  it("gives a role without the export right its refusal and reads nothing", async () => {
    vi.mocked(requireAuth).mockResolvedValue(NextResponse.json({ error: "Forbidden" }, { status: 403 }) as never)
    const res = await exportContracts(request("/api/v1/contracts/export"))
    expect(res.status).toBe(403)
    expect((prisma as unknown as { contract: { findMany: ReturnType<typeof vi.fn> } }).contract.findMany).not.toHaveBeenCalled()
  })

  it("is in Russian when nothing names a language: sheet, headings, type and status in words", async () => {
    const wb = await workbookOf(await exportContracts(request("/api/v1/contracts/export")))
    expect(wb.worksheets.map((ws) => ws.name)).toEqual(["Договоры"])
    const ws = wb.worksheets[0]
    expect(rowText(ws, 1)).toEqual([
      "Договор №", "Название", "Компания", "Вид договора", "Статус", "Сумма", "Валюта", "Дата начала", "Дата окончания", "Теги",
    ])
    const first = rowText(ws, 2)
    expect(first[3]).toBe(ru.contracts.typeService)
    expect(first[4]).toBe(ru.contracts.statusActive)
    const second = rowText(ws, 3)
    expect(second[2]).toBe("Əli Məmmədov") // a private person stands where the company would
    expect(second[3]).toBe(ru.contracts.typeLease)
    expect(second[4]).toBe(ru.contracts.statusPendingApproval)
  })

  it("leaves no code of a known type or status in any cell", async () => {
    for (const lang of ["ru", "az", "en"] as const) {
      const wb = await workbookOf(await exportContracts(request(`/api/v1/contracts/export?lang=${lang}`)))
      const cells = everyCell(wb)
      for (const code of ["service_agreement", "lease", "active", "pending_approval", "draft"]) {
        expect(cells, `${lang}: «${code}» is a code, not a word`).not.toContain(code)
      }
    }
  })

  it("keeps a type the catalog does not know as it was written", async () => {
    const wb = await workbookOf(await exportContracts(request("/api/v1/contracts/export")))
    expect(rowText(wb.worksheets[0], 4)[3]).toBe("barter")
  })

  it("follows the interface language, and ?lang= wins over it", async () => {
    const english = await workbookOf(await exportContracts(request("/api/v1/contracts/export", "en")))
    expect(english.worksheets[0].name).toBe("Contracts")
    expect(rowText(english.worksheets[0], 2)[4]).toBe(en.contracts.statusActive)

    const azeri = await workbookOf(await exportContracts(request("/api/v1/contracts/export?lang=az", "en")))
    expect(azeri.worksheets[0].name).toBe("Müqavilələr")
    expect(rowText(azeri.worksheets[0], 2)[3]).toBe(az.contracts.typeService)
    expect(rowText(azeri.worksheets[0], 2)[4]).toBe(az.contracts.statusActive)
  })

  it("does not take a made-up language for one", async () => {
    const wb = await workbookOf(await exportContracts(request("/api/v1/contracts/export?lang=de")))
    expect(wb.worksheets[0].name).toBe("Договоры")
  })
})

describe("contract analytics as an Excel file", () => {
  it("names its five sheets in the language of the person exporting, each short enough for Excel", async () => {
    const expected: Record<Lang, string[]> = {
      ru: ["Сводка", "По виду договора", "Истекают по кварталам", "Договоры по статусам", "Отклонения"],
      az: ["Xülasə", "Müqavilə növünə görə", "Rüblər üzrə bitənlər", "Statuslar üzrə müqavilələr", "Kənarlaşmalar"],
      en: ["Summary", "By contract type", "Ending by quarter", "Contracts by status", "Departures"],
    }
    for (const lang of ["ru", "az", "en"] as const) {
      const wb = await workbookOf(await exportAnalytics(request("/api/v1/contract-analytics/export", lang)))
      const names = wb.worksheets.map((ws) => ws.name)
      expect(names).toEqual(expected[lang])
      for (const name of names) expect(name.length).toBeLessThanOrEqual(31)
    }
  })

  it("writes the type, the status and the severity as the words the analytics page shows", async () => {
    for (const lang of ["ru", "az", "en"] as const) {
      const wb = await workbookOf(await exportAnalytics(request(`/api/v1/contract-analytics/export?lang=${lang}`)))
      const catalog = CATALOGS[lang]
      const [, byType, , statuses, departures] = wb.worksheets
      expect(rowText(byType, 2)[0]).toBe(catalog.contracts.typeService)
      expect(rowText(statuses, 2)[0]).toBe(catalog.contractAnalytics.status.pending_approval)
      expect(rowText(statuses, 3)[0]).toBe(catalog.contractAnalytics.status.active)
      expect(rowText(departures, 2)[0]).toBe(catalog.contractAnalytics.severity.critical)
      const cells = everyCell(wb)
      for (const code of ["service_agreement", "unknown", "pending_approval", "active", "critical", "warning", "info"]) {
        expect(cells, `${lang}: «${code}» is a code, not a word`).not.toContain(code)
      }
    }
  })

  it("gives money for each currency separately and never one sum of two currencies", async () => {
    const wb = await workbookOf(await exportAnalytics(request("/api/v1/contract-analytics/export")))
    const [summary, byType] = wb.worksheets
    const metrics = new Map<string, string>()
    summary.eachRow((row, n) => {
      if (n > 1) metrics.set(String(row.getCell(1).value), String(row.getCell(2).value))
    })
    expect(metrics.get("Общая сумма, AZN")).toBe("90000.00")
    expect(metrics.get("Общая сумма, USD")).toBe("35000.00")
    expect(metrics.get("Ежемесячная выручка, AZN")).toBe("7500.00")
    expect([...metrics.values()]).not.toContain("125000.00") // AZN and USD added together
    expect(rowText(byType, 2)[2]).toBe("90000.00 AZN · 3500.00 USD")
  })

  it("says so in words when a sheet has nothing to show", async () => {
    vi.mocked(computeContractAnalytics).mockResolvedValue({ ...analytics, byType: [], cohorts: [], approvalFlow: [] } as never)
    const wb = await workbookOf(await exportAnalytics(request("/api/v1/contract-analytics/export?lang=en")))
    const [, byType, cohorts, statuses] = wb.worksheets
    expect(rowText(byType, 2)[0]).toBe("No contracts in force")
    expect(rowText(cohorts, 2)[0]).toBe("No contracts ending in the next 12 months")
    expect(rowText(statuses, 2)[0]).toBe("No contracts")
  })
})
