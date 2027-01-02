/**
 * «Настройки → Ключи ИИ» and the AI spend (owner, 2027-01-02: «цены … не пиши нигде», «некоторым тенантам вообще не
 * буду открывать доступ к ключам»).
 *
 *  - A client's administrator enters a key only where LeadDrive opened the page; the answer carries no amount.
 *  - A key is saved only after the provider accepted it, and never comes back to the screen.
 *  - What the AI cost, its Excel file and the monthly limit are LeadDrive's administrator's alone.
 *
 * The journal arithmetic itself runs on a real Postgres in ai-gateway-postgres.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest, NextResponse } from "next/server"

const state = vi.hoisted(() => ({
  role: "admin",
  platform: true,
  sql: vi.fn(),
  findOrg: vi.fn(),
  updateOrg: vi.fn(),
  audit: vi.fn(),
  verify: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  list: vi.fn(),
  report: vi.fn(),
}))

vi.mock("@/lib/with-rls", () => {
  const wrap = (fn: (req: NextRequest, auth: { orgId: string; userId: string; role: string }) => Promise<Response>) =>
    (req: NextRequest) => fn(req, { orgId: "org1", userId: "u1", role: state.role })
  return { withRlsSessionAuth: wrap, withRls: (fn: (req: NextRequest, ctx: { orgId: string }) => Promise<Response>) => (req: NextRequest) => fn(req, { orgId: "org1" }) }
})
vi.mock("@/lib/prisma", () => ({
  prisma: { organization: { findUnique: state.findOrg, update: state.updateOrg }, $executeRaw: state.sql },
  logAudit: state.audit,
}))
vi.mock("@/lib/rls-context", () => ({ runWithTenant: (_org: string, fn: () => unknown) => fn(), runWithRlsBypass: (fn: () => unknown) => fn() }))
vi.mock("@/lib/superadmin-guard", () => ({
  requireSuperAdmin: async () => state.platform ? { orgId: "leaddrive", userId: "owner", role: "superadmin" } : NextResponse.json({ error: "Forbidden" }, { status: 403 }),
}))
vi.mock("@/lib/ai/budget", async () => {
  // The readers and the ranges are the real ones: the route stores what they say is in force.
  const actual = await vi.importActual<typeof import("@/lib/ai/budget")>("@/lib/ai/budget")
  return {
    ...actual,
    checkAiBudget: vi.fn(async () => ({ allowed: true, spent: 0.05, limit: 5, remaining: 4.95, resetsAt: "2027-01-01T00:00:00.000Z" })),
    getAiLimits: vi.fn(async () => ({ maxRepliesPerContactPerMonth: 900, maxOutputTokens: 1024 })),
  }
})
vi.mock("@/lib/ai/gateway", async () => {
  const features = await import("@/lib/ai/gateway/features")
  const report = await import("@/lib/ai/gateway/spend-report")
  const account = await import("@/lib/ai/gateway/google-service-account")
  return {
    parseServiceAccount: account.parseServiceAccount,
    serviceAccountSecret: account.serviceAccountSecret,
    SERVICE_ACCOUNT_MAX_CHARS: account.SERVICE_ACCOUNT_MAX_CHARS,
    AI_PROVIDERS: features.AI_PROVIDERS,
    isSelfKeyProvider: features.isSelfKeyProvider,
    aiFeatureLabel: features.aiFeatureLabel,
    RANGES_FOR: report.RANGES_FOR,
    isSpendGranularity: report.isSpendGranularity,
    isSpendRange: report.isSpendRange,
    verifyProviderKey: state.verify,
    saveTenantAiCredential: state.save,
    deleteTenantAiCredential: state.remove,
    listTenantAiCredentials: state.list,
    aiSpendReport: state.report,
  }
})

vi.mock("@/lib/ai/gateway/provider-uses", () => ({
  providerUses: vi.fn(async () => [{ provider: "anthropic", uses: ["davinci"] }]),
}))

import * as keys from "@/app/api/v1/settings/ai-keys/route"
import * as spend from "@/app/api/v1/admin/tenants/[id]/ai-spend/route"
import * as exportRoute from "@/app/api/v1/admin/tenants/[id]/ai-spend/export/route"
import * as budget from "@/app/api/v1/settings/ai-budget/route"

const CLIENT = { params: Promise.resolve({ id: "client-1" }) }
const KEY = "sk-ant-api03-a-real-looking-key-ABCD" // gitleaks:allow — not a key

function req(url: string, method = "GET", body?: unknown) {
  return new NextRequest(`https://app.test${url}`, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}),
  })
}

const REPORT = {
  granularity: "week", range: "90d", timeZone: "Asia/Baku", start: "2026-08-10T20:00:00.000Z", firstDay: "2026-08-11", lastDay: "2026-11-10",
  periods: [{ period: "2026-11-09", costUsd: 0.6, calls: 2, byFeature: { "davinci-chat": 0.6 } }],
  rows: [
    { feature: "davinci-chat", agentId: "a1", agentName: "Support Pro", provider: "anthropic", model: "claude-haiku-5-5", keySource: "platform", calls: 2, inputTokens: 2020, outputTokens: 200, costUsd: 0.6, estimated: false },
    // An organization's AI calls, priced by their length: the station sent no token count.
    { feature: "ai-call", agentId: null, agentName: null, provider: "gemini", model: "gemini-3.8-live", keySource: "platform", calls: 3, inputTokens: 0, outputTokens: 0, costUsd: 0.31, estimated: true },
  ],
  totals: { calls: 2, costUsd: 0.6 }, firstCallAt: "2026-11-09T10:00:00.000Z", budget: { spent: 0.05, limit: 5, remaining: 4.95, resetsAt: "2027-01-01T00:00:00.000Z" },
}

beforeEach(() => {
  vi.clearAllMocks()
  state.role = "admin"
  state.platform = true
  state.sql.mockResolvedValue(1)
  state.findOrg.mockResolvedValue({ aiPlatformKey: true, settings: {}, features: ["ai_own_keys"] })
  state.updateOrg.mockResolvedValue({})
  state.list.mockResolvedValue([])
  state.save.mockResolvedValue({ keyHint: "…ABCD", status: "ok" })
  state.report.mockResolvedValue(REPORT)
})

describe("AI spend report and provider keys", () => {
  it.each(["manager", "sales", "support", "viewer"])("refuse %s: the keys are the admin's", async (role) => {
    state.role = role
    expect((await keys.GET(req("/api/v1/settings/ai-keys"))).status).toBe(403)
    expect((await keys.PUT(req("/api/v1/settings/ai-keys", "PUT", { provider: "anthropic", key: KEY }))).status).toBe(403)
    expect((await keys.DELETE(req("/api/v1/settings/ai-keys?provider=anthropic", "DELETE"))).status).toBe(403)
    expect(state.verify).not.toHaveBeenCalled()
    expect(state.save).not.toHaveBeenCalled()
    expect(state.remove).not.toHaveBeenCalled()
  })

  it("takes no key where LeadDrive did not open the page: nothing is checked, saved or removed", async () => {
    state.findOrg.mockResolvedValue({ aiPlatformKey: true, features: ["ai"] })
    for (const res of [
      await keys.GET(req("/api/v1/settings/ai-keys")),
      await keys.PUT(req("/api/v1/settings/ai-keys", "PUT", { provider: "anthropic", key: KEY })),
      await keys.DELETE(req("/api/v1/settings/ai-keys?provider=anthropic", "DELETE")),
    ]) {
      expect(res.status).toBe(403)
      expect((await res.json()).code).toBe("NOT_OPENED")
    }
    expect(state.verify).not.toHaveBeenCalled()
    expect(state.save).not.toHaveBeenCalled()
    expect(state.remove).not.toHaveBeenCalled()
  })

  it("shows the spend, the file and the limit to LeadDrive's administrator alone", async () => {
    state.platform = false
    const url = "/api/v1/admin/tenants/client-1/ai-spend"
    expect((await spend.GET(req(url), CLIENT)).status).toBe(403)
    expect((await spend.PATCH(req(url, "PATCH", { monthlyLimit: 5 }), CLIENT)).status).toBe(403)
    expect((await exportRoute.GET(req(`${url}/export`), CLIENT)).status).toBe(403)
    expect(state.report).not.toHaveBeenCalled()
    expect(state.sql).not.toHaveBeenCalled()
  })

  it("sets and clears a client's monthly limit, and refuses what is not a sum of dollars a month", async () => {
    const url = "/api/v1/admin/tenants/client-1/ai-spend"
    for (const monthlyLimit of [0, 0.5, -5, 300_001, "20", true, undefined]) {
      expect((await spend.PATCH(req(url, "PATCH", { monthlyLimit }), CLIENT)).status).toBe(400)
    }
    expect(state.sql).not.toHaveBeenCalled()
    for (const monthlyLimit of [300, null]) expect((await spend.PATCH(req(url, "PATCH", { monthlyLimit }), CLIENT)).status).toBe(200)
    expect(state.sql.mock.calls.map(([query]) => (query as { values: unknown[] }).values)).toEqual([['{"aiMonthlyBudgetUsd":300}', "client-1"], ["{}", "client-1"]])
    state.sql.mockResolvedValue(0)
    expect((await spend.PATCH(req(url, "PATCH", { monthlyLimit: 5 }), CLIENT)).status).toBe(404)
  })

  it("passes the viewer's zone and the window, and refuses a window the granularity does not offer", async () => {
    const res = await spend.GET(req("/api/v1/admin/tenants/client-1/ai-spend?granularity=day&range=30d&tz=Asia/Baku"), CLIENT)
    expect(res.status).toBe(200)
    expect(state.report).toHaveBeenCalledWith("client-1", { granularity: "day", range: "30d", timeZone: "Asia/Baku" })
    expect((await spend.GET(req("/api/v1/admin/tenants/client-1/ai-spend?granularity=day&range=12m"), CLIENT)).status).toBe(400)
    expect((await spend.GET(req("/api/v1/admin/tenants/client-1/ai-spend?granularity=hour&range=7d"), CLIENT)).status).toBe(400)
  })

  it("exports the same report as an Excel workbook named by its days", async () => {
    const res = await exportRoute.GET(req("/api/v1/admin/tenants/client-1/ai-spend/export?granularity=week&range=90d&tz=Asia/Baku&lang=ru"), CLIENT)
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toContain("spreadsheetml")
    expect(res.headers.get("content-disposition")).toContain("ai-spend-2026-08-11-2026-11-10.xlsx")
    const ExcelJS = (await import("exceljs")).default
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.load(Buffer.from(await res.arrayBuffer()) as never)
    const sheet = wb.worksheets[0]
    expect(sheet.name).toBe("По сервисам")
    expect(sheet.getRow(2).getCell(1).value).toBe("Da Vinci — чат")
    expect(sheet.getRow(2).getCell(2).value).toBe("Support Pro")
    expect(sheet.getRow(2).getCell(9).value).toBe(0.6)
    // A cost the provider counted says nothing; one priced by the calls' length says so.
    expect(sheet.getRow(1).getCell(10).value).toBe("Как посчитано")
    expect(sheet.getRow(2).getCell(10).value).toBe("")
    expect(sheet.getRow(3).getCell(1).value).toBe("Звонки ИИ — разговор")
    expect(sheet.getRow(3).getCell(9).value).toBe(0.31)
    expect(sheet.getRow(3).getCell(10).value).toBe("оценка по длительности")
  })

  it("saves a key only after the provider accepted it, and answers with its hint, never the key", async () => {
    state.verify.mockResolvedValue("ok")
    state.list.mockResolvedValue([{ provider: "anthropic", keyHint: "…ABCD", status: "ok" }])
    const res = await keys.PUT(req("/api/v1/settings/ai-keys", "PUT", { provider: "anthropic", key: `  ${KEY} ` }))
    expect(res.status).toBe(200)
    expect(state.verify).toHaveBeenCalledWith("anthropic", KEY)
    expect(state.save).toHaveBeenCalledWith({ orgId: "org1", provider: "anthropic", secret: KEY, userId: "u1", status: "ok" })
    const json = await res.json()
    // Which modules call each provider and its 30-day spend come with the keys.
    expect(json.data.providers).toEqual([{ provider: "anthropic", uses: ["davinci"] }])
    const text = JSON.stringify(json)
    expect(text).not.toContain(KEY)
    expect(text).toContain("…ABCD")
    expect(JSON.stringify(state.audit.mock.calls)).not.toContain(KEY)
  })

  it.each([
    ["invalid", 400, "KEY_REFUSED"],
    ["unreachable", 502, "PROVIDER_UNREACHABLE"],
  ])("does not save a key the provider answered %s for", async (check, status, code) => {
    state.verify.mockResolvedValue(check)
    const res = await keys.PUT(req("/api/v1/settings/ai-keys", "PUT", { provider: "anthropic", key: KEY }))
    expect(res.status).toBe(status)
    expect((await res.json()).code).toBe(code)
    expect(state.save).not.toHaveBeenCalled()
  })

  it("takes a Google Cloud service-account file for the line's speech: only what the calls need is kept, and the screen sees the project", async () => {
    // Owner, 2026-11-30: «все расходы по звонку нужно на него поставить… каждый тенант отдельно».
    const pem = "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n-----END PRIVATE KEY-----\n" // gitleaks:allow — not a key
    const file = JSON.stringify({
      type: "service_account", project_id: "client-project-1", private_key_id: "0123abcd", private_key: pem,
      client_email: "line@client-project-1.iam.gserviceaccount.com", client_id: "1", token_uri: "https://oauth2.googleapis.com/token",
    }, null, 2)
    const kept = JSON.stringify({ type: "service_account", project_id: "client-project-1",
      client_email: "line@client-project-1.iam.gserviceaccount.com", private_key: pem })
    state.verify.mockResolvedValue("ok")
    state.save.mockResolvedValue({ keyHint: "client-project-1", status: "ok" })
    state.list.mockResolvedValue([{ provider: "google_speech", keyHint: "client-project-1", status: "ok" }])
    const res = await keys.PUT(req("/api/v1/settings/ai-keys", "PUT", { provider: "google_speech", key: `\n${file}\n` }))
    expect(res.status).toBe(200)
    expect(state.verify).toHaveBeenCalledWith("google_speech", kept)
    expect(state.save).toHaveBeenCalledWith({ orgId: "org1", provider: "google_speech", secret: kept, userId: "u1", status: "ok", hint: "client-project-1" })
    const answered = JSON.stringify(await res.json())
    expect(answered).toContain("client-project-1")
    expect(answered).not.toContain("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7")
    expect(JSON.stringify(state.audit.mock.calls)).not.toContain("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7")
  })

  it("takes no key for an unknown provider, nor something that is not a key — a typed key is no service-account file", async () => {
    const unknown = await keys.PUT(req("/api/v1/settings/ai-keys", "PUT", { provider: "made-up", key: KEY }))
    expect(unknown.status).toBe(400)
    expect((await unknown.json()).code).toBe("PROVIDER_NOT_OPEN")
    for (const key of [KEY, "{}", JSON.stringify({ type: "service_account", project_id: "client-project-1" }), `{"type":"service_account","pad":"${"x".repeat(20_000)}"}`]) {
      const res = await keys.PUT(req("/api/v1/settings/ai-keys", "PUT", { provider: "google_speech", key }))
      expect(res.status).toBe(400)
      expect((await res.json()).code).toBe("KEY_MALFORMED")
    }
    expect((await keys.PUT(req("/api/v1/settings/ai-keys", "PUT", { provider: "anthropic", key: "short" }))).status).toBe(400)
    expect((await keys.PUT(req("/api/v1/settings/ai-keys", "PUT", { provider: "anthropic", key: "sk-ant with spaces inside the key" }))).status).toBe(400)
    expect(state.verify).not.toHaveBeenCalled()
    expect(state.save).not.toHaveBeenCalled()
  })

  it("removes the organization's key and says so in the audit log", async () => {
    expect((await keys.DELETE(req("/api/v1/settings/ai-keys?provider=anthropic", "DELETE"))).status).toBe(200)
    expect(state.remove).toHaveBeenCalledWith("org1", "anthropic")
    expect(state.audit).toHaveBeenCalledWith("org1", "delete", "ai_provider_key", "anthropic", "anthropic", { userId: "u1" })
  })
})

describe("the client's own settings carry no amount", () => {
  it("says whether the AI runs, never what it cost or the limit", async () => {
    const body = await (await budget.GET(req("/api/v1/settings/ai-budget"))).json()
    expect(body.data).toEqual({ allowed: true, resetsAt: "2027-01-01T00:00:00.000Z", limits: { maxRepliesPerContactPerMonth: 900, maxOutputTokens: 1024 } })
  })

  it("leaves the monthly limit as LeadDrive set it, even when an old tab sends one", async () => {
    state.findOrg.mockResolvedValue({ settings: { aiMonthlyBudgetUsd: 300 } })
    const res = await budget.PATCH(req("/api/v1/settings/ai-budget", "PATCH", { monthlyLimit: null, limit: 9, aiLimits: { maxOutputTokens: 800 } }))
    expect(res.status).toBe(200)
    expect(state.updateOrg.mock.calls[0][0].data.settings.aiMonthlyBudgetUsd).toBe(300)
  })

  it("leaves the reply limits to the organization's admin", async () => {
    const aiLimits = { maxRepliesPerContactPerMonth: 10 }
    expect((await budget.PATCH(req("/api/v1/settings/ai-budget", "PATCH", { aiLimits }))).status).toBe(200)
    state.role = "manager"
    expect((await budget.PATCH(req("/api/v1/settings/ai-budget", "PATCH", { aiLimits }))).status).toBe(403)
  })

  it("forgets the removed per-conversation cap, even from a tab that still sends it", async () => {
    state.findOrg.mockResolvedValue({ settings: { aiLimits: { maxRepliesPerConversation: 50, maxRepliesPerContactPerMonth: 900, maxOutputTokens: 1024 } } })
    const aiLimits = { maxRepliesPerConversation: 50, maxRepliesPerContactPerMonth: 120, maxOutputTokens: 1024 }
    expect((await budget.PATCH(req("/api/v1/settings/ai-budget", "PATCH", { aiLimits }))).status).toBe(200)
    expect(state.updateOrg).toHaveBeenLastCalledWith({ where: { id: "org1" }, data: { settings: { aiLimits: { maxRepliesPerContactPerMonth: 120, maxOutputTokens: 1024 } } } })
  })

  it("a cap stored per day is written as its thirty days the first time the limits are saved", async () => {
    state.findOrg.mockResolvedValue({ settings: { aiLimits: { maxRepliesPerContactPerDay: 7, maxOutputTokens: 512 } } })
    expect((await budget.PATCH(req("/api/v1/settings/ai-budget", "PATCH", { aiLimits: { maxOutputTokens: 800 } }))).status).toBe(200)
    expect(state.updateOrg).toHaveBeenLastCalledWith({ where: { id: "org1" }, data: { settings: { aiLimits: { maxRepliesPerContactPerMonth: 210, maxOutputTokens: 800 } } } })
  })

  // A tab opened before the change sends the per-day field; it cannot be read as a monthly number.
  it("ignores the per-day field of an old tab, and refuses a monthly number out of range", async () => {
    state.findOrg.mockResolvedValue({ settings: { aiLimits: { maxRepliesPerContactPerMonth: 300, maxOutputTokens: 1024 } } })
    expect((await budget.PATCH(req("/api/v1/settings/ai-budget", "PATCH", { aiLimits: { maxRepliesPerContactPerDay: 5, maxOutputTokens: 1024 } }))).status).toBe(200)
    expect(state.updateOrg).toHaveBeenLastCalledWith({ where: { id: "org1" }, data: { settings: { aiLimits: { maxRepliesPerContactPerMonth: 300, maxOutputTokens: 1024 } } } })
    state.updateOrg.mockClear()
    for (const maxRepliesPerContactPerMonth of [0, -1, 1.5, 30_001]) {
      expect((await budget.PATCH(req("/api/v1/settings/ai-budget", "PATCH", { aiLimits: { maxRepliesPerContactPerMonth } }))).status).toBe(400)
    }
    expect(state.updateOrg).not.toHaveBeenCalled()
  })
})
