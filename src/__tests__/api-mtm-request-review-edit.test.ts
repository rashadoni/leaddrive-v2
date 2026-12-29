import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@/lib/prisma", async () => {
  const { makeMtmPrismaMock } = await import("./mocks/mtm-prisma")
  return { prisma: makeMtmPrismaMock() }
})
vi.mock("@/lib/with-mtm-rls-auth", () => ({
  withRouteFieldRlsAuth: (_action: unknown, handler: (...args: unknown[]) => unknown) =>
    (req: NextRequest, ctx: unknown) => handler(req, {
      orgId: "org-1", userId: "manager-user", role: "admin", email: "m@example.test", name: "Manager", agentId: null, principal: "web",
    }, ctx),
}))
vi.mock("@/lib/mtm/route-permissions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mtm/route-permissions")>()
  return { ...actual, resolveMtmRouteActor: vi.fn() }
})
vi.mock("@/lib/mtm-audit", () => ({ writeMtmAudit: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/mtm-settings", () => ({ getMtmSettings: vi.fn().mockResolvedValue({ timezone: "Asia/Baku" }) }))

import { PATCH as editDoctor } from "@/app/api/v1/mtm/contact-create-requests/[id]/review-edit/route"
import { PATCH as editPlace } from "@/app/api/v1/mtm/customer-create-requests/[id]/review-edit/route"
import { PATCH as editChange } from "@/app/api/v1/mtm/contact-change-requests/[id]/review-edit/route"
import { prisma } from "@/lib/prisma"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { writeMtmAudit } from "@/lib/mtm-audit"

// Zeytun via the owner, 2026-12-29: «чтоб мог перед добавлением редактировать … даже те, которые уже пришли и открыты».
const STAMP = "2026-12-29T08:00:00.000Z"
const context = { params: Promise.resolve({ id: "request-1" }) }
const patch = (url: string, body: unknown) => new NextRequest(`http://localhost${url}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

const doctorRequest = {
  id: "request-1", organizationId: "org-1", requestedByAgentId: "agent-1", status: "SUBMITTED", updatedAt: new Date(STAMP),
  displayName: "Aysel Misal", specialtyName: "Kardioloq", phone: null, clinicName: "Xetai Tibb", address: null, notes: null,
  requestedCustomerId: null, placeLatitude: 40.38, placeLongitude: 49.86,
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveMtmRouteActor).mockResolvedValue({ agentId: null, role: "ADMIN", scopedAgentIds: null } as never)
})

describe("PATCH contact-create-requests/[id]/review-edit — a new doctor", () => {
  beforeEach(() => {
    vi.mocked(prisma.mtmContactCreateRequest.findFirst).mockResolvedValue(doctorRequest as never)
    vi.mocked(prisma.mtmContactCreateRequest.updateMany).mockResolvedValue({ count: 1 } as never)
  })

  it("writes the corrected name into the request, only on the version the manager read, and keeps old → new", async () => {
    const response = await editDoctor(patch("/api/v1/mtm/contact-create-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, displayName: "Aysel Misalova" }), context)
    expect(response.status).toBe(200)
    expect(prisma.mtmContactCreateRequest.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: "request-1", organizationId: "org-1", updatedAt: new Date(STAMP) }),
      data: { displayName: "Aysel Misalova" },
    })
    expect(writeMtmAudit).toHaveBeenCalledWith(expect.objectContaining({
      action: "CONTACT_CREATE_REQUEST_EDITED", oldData: { displayName: "Aysel Misal" }, newData: { displayName: "Aysel Misalova" },
    }))
  })

  it("sets the request to a clinic of the base, so the approval makes no second card of it", async () => {
    vi.mocked(prisma.mtmCustomer.findFirst).mockResolvedValue({ id: "clinic-1", name: "Xətai Tibb Mərkəzi" } as never)
    await editDoctor(patch("/api/v1/mtm/contact-create-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, clinicName: "Xətai Tibb Mərkəzi", clinicCustomerId: "clinic-1" }), context)
    expect(prisma.mtmContactCreateRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { clinicName: "Xətai Tibb Mərkəzi", requestedCustomerId: "clinic-1", placeLatitude: null, placeLongitude: null },
    }))
  })

  it("refuses: another manager's correction meanwhile, a decided request, one's own request, a clinic not of the base", async () => {
    vi.mocked(prisma.mtmContactCreateRequest.updateMany).mockResolvedValueOnce({ count: 0 } as never)
    const stale = await editDoctor(patch("/api/v1/mtm/contact-create-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, phone: "+994501112233" }), context)
    expect([stale.status, (await stale.json()).code]).toEqual([409, "MTM_REQUEST_EDIT_STALE"])

    vi.mocked(prisma.mtmContactCreateRequest.findFirst).mockResolvedValueOnce({ ...doctorRequest, status: "APPROVED" } as never)
    const decided = await editDoctor(patch("/api/v1/mtm/contact-create-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, phone: "1" }), context)
    expect([decided.status, (await decided.json()).code]).toEqual([409, "MTM_REQUEST_EDIT_DECIDED"])

    vi.mocked(resolveMtmRouteActor).mockResolvedValueOnce({ agentId: "agent-1", role: "MANAGER", scopedAgentIds: null } as never)
    const own = await editDoctor(patch("/api/v1/mtm/contact-create-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, phone: "1" }), context)
    expect([own.status, (await own.json()).code]).toEqual([403, "MTM_SELF_REVIEW_DENIED"])

    vi.mocked(prisma.mtmCustomer.findFirst).mockResolvedValueOnce(null)
    const gone = await editDoctor(patch("/api/v1/mtm/contact-create-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, clinicCustomerId: "nope" }), context)
    expect([gone.status, (await gone.json()).code]).toEqual([400, "MTM_REQUEST_EDIT_CLINIC"])

    vi.mocked(resolveMtmRouteActor).mockResolvedValueOnce({ agentId: "m-2", role: "MANAGER", scopedAgentIds: ["agent-9"] } as never)
    const outside = await editDoctor(patch("/api/v1/mtm/contact-create-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, phone: "1" }), context)
    expect(outside.status).toBe(403)
    expect(prisma.mtmContactCreateRequest.updateMany).toHaveBeenCalledTimes(1)
  })
})

describe("PATCH customer-create-requests/[id]/review-edit — a new institution", () => {
  it("corrects the name and the category", async () => {
    vi.mocked(prisma.mtmCustomerCreateRequest.findFirst).mockResolvedValue({
      id: "request-1", organizationId: "org-1", requestedByAgentId: "agent-1", status: "SUBMITTED", updatedAt: new Date(STAMP),
      name: "Aptek 5", objectType: "PHARMACY", address: null, city: null, district: null, contactPerson: null, phone: null, category: null,
    } as never)
    vi.mocked(prisma.mtmCustomerCreateRequest.updateMany).mockResolvedValue({ count: 1 } as never)
    const response = await editPlace(patch("/api/v1/mtm/customer-create-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, name: "Zeytun Aptek 5", category: "B" }), context)
    expect(response.status).toBe(200)
    expect(prisma.mtmCustomerCreateRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { name: "Zeytun Aptek 5", category: "B" } }))
  })
})

describe("PATCH contact-change-requests/[id]/review-edit — a doctor's data and workplace", () => {
  it("corrects a field the agent sent and checks the payload as the agent's request was checked", async () => {
    vi.mocked(prisma.mtmContactChangeRequest.findFirst).mockResolvedValue({
      id: "request-1", organizationId: "org-1", requestedByAgentId: "agent-1", status: "SUBMITTED", updatedAt: new Date(STAMP), kind: "CONTACT_UPDATE", contactId: "contact-1",
      payload: { phone: "+994501112233" },
    } as never)
    vi.mocked(prisma.mtmContactChangeRequest.updateMany).mockResolvedValue({ count: 1 } as never)
    const ok = await editChange(patch("/api/v1/mtm/contact-change-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, fields: { phone: "+994551112233" } }), context)
    expect(ok.status).toBe(200)
    expect(prisma.mtmContactChangeRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { payload: { phone: "+994551112233" } } }))

    const added = await editChange(patch("/api/v1/mtm/contact-change-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, fields: { email: "a@b.az" } }), context)
    expect([added.status, (await added.json()).field]).toEqual([400, "email"])
  })

  it("corrects a new place's name; a place-ending request is decided as it came", async () => {
    vi.mocked(prisma.mtmContactChangeRequest.findFirst).mockResolvedValueOnce({
      id: "request-1", organizationId: "org-1", requestedByAgentId: "agent-1", status: "SUBMITTED", updatedAt: new Date(STAMP), kind: "WORKPLACE_UPSERT", contactId: "contact-1",
      payload: { newPlace: { name: "Xetai Tibb", address: "Yusif Səfərov 25" }, jobTitle: null },
    } as never)
    vi.mocked(prisma.mtmContactChangeRequest.updateMany).mockResolvedValue({ count: 1 } as never)
    const ok = await editChange(patch("/api/v1/mtm/contact-change-requests/request-1/review-edit", { expectedUpdatedAt: STAMP, placeName: "Xətai Tibb Mərkəzi" }), context)
    expect(ok.status).toBe(200)
    expect(prisma.mtmContactChangeRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { payload: { newPlace: { name: "Xətai Tibb Mərkəzi", address: "Yusif Səfərov 25" }, jobTitle: null } },
    }))

    vi.mocked(prisma.mtmContactChangeRequest.findFirst).mockResolvedValueOnce({
      id: "request-1", organizationId: "org-1", requestedByAgentId: "agent-1", status: "SUBMITTED", updatedAt: new Date(STAMP), kind: "WORKPLACE_END", contactId: "contact-1", payload: {},
    } as never)
    const end = await editChange(patch("/api/v1/mtm/contact-change-requests/request-1/review-edit", { expectedUpdatedAt: STAMP }), context)
    expect([end.status, (await end.json()).code]).toEqual([409, "MTM_REQUEST_EDIT_KIND"])
  })
})
