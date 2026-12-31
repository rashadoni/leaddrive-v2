import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({
  prisma: {
    organization: { findUnique: vi.fn(), findMany: vi.fn(), delete: vi.fn() },
    mtmAgentWorkday: { count: vi.fn() },
    mtmAgentWorkdayEvent: { count: vi.fn() },
    mtmAgentLocation: { count: vi.fn() },
    mtmHrmRequest: { count: vi.fn() },
    mtmWorkCalendarDay: { count: vi.fn() },
    mtmAuditLog: { count: vi.fn() },
    workforcePolicy: { count: vi.fn() },
    workforceShiftTemplate: { count: vi.fn() },
    workforceShiftAssignment: { count: vi.fn() },
    workforceShiftDefaultAssignment: { count: vi.fn() },
    workforcePolicySnapshot: { count: vi.fn() },
    workforceShiftSnapshot: { count: vi.fn() },
    workforceWorkdayScheduleSnapshot: { count: vi.fn() },
    workforceAttendanceException: { count: vi.fn() },
    workforceTimeCorrection: { count: vi.fn() },
    workforceTimesheetApproval: { count: vi.fn() },
    $queryRaw: vi.fn(),
    workforceWorkdayReopen: { count: vi.fn() },
    contractFile: { findMany: vi.fn() },
    taskAttachment: { findMany: vi.fn() },
    dealFile: { findMany: vi.fn() },
    teamMessageFile: { findMany: vi.fn() },
    mtmDocument: { findMany: vi.fn() },
    ticketAttachment: { findMany: vi.fn() },
    mtmPhoto: { findMany: vi.fn() },
    mtmAttendanceAttachment: { findMany: vi.fn() },
    bookingPage: { findMany: vi.fn() },
    eQaimeInvoice: { findMany: vi.fn() },
    productionSpec: { findMany: vi.fn() },
    productionOrder: { findMany: vi.fn() },
    $executeRaw: vi.fn(),
    $executeRawUnsafe: vi.fn(),
    $transaction: vi.fn(),
  },
  logAudit: vi.fn(),
}))

import { prisma } from "@/lib/prisma"
import { hardDeleteTenant, WorkforceRetentionBlockedError } from "@/lib/tenant-provisioning"

type RetentionPrisma = {
  organization: { findUnique: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> }
  mtmAgentWorkday: { count: ReturnType<typeof vi.fn> }
  mtmAgentWorkdayEvent: { count: ReturnType<typeof vi.fn> }
  mtmAgentLocation: { count: ReturnType<typeof vi.fn> }
  mtmHrmRequest: { count: ReturnType<typeof vi.fn> }
  mtmWorkCalendarDay: { count: ReturnType<typeof vi.fn> }
  mtmAuditLog: { count: ReturnType<typeof vi.fn> }
  workforcePolicy: { count: ReturnType<typeof vi.fn> }
  workforceShiftTemplate: { count: ReturnType<typeof vi.fn> }
  workforceShiftAssignment: { count: ReturnType<typeof vi.fn> }
  workforceShiftDefaultAssignment: { count: ReturnType<typeof vi.fn> }
  workforcePolicySnapshot: { count: ReturnType<typeof vi.fn> }
  workforceShiftSnapshot: { count: ReturnType<typeof vi.fn> }
  workforceWorkdayScheduleSnapshot: { count: ReturnType<typeof vi.fn> }
  workforceAttendanceException: { count: ReturnType<typeof vi.fn> }
  workforceTimeCorrection: { count: ReturnType<typeof vi.fn> }
  workforceTimesheetApproval: { count: ReturnType<typeof vi.fn> }
  $queryRaw: ReturnType<typeof vi.fn>
  workforceWorkdayReopen: { count: ReturnType<typeof vi.fn> }
  contractFile: { findMany: ReturnType<typeof vi.fn> }
  taskAttachment: { findMany: ReturnType<typeof vi.fn> }
  dealFile: { findMany: ReturnType<typeof vi.fn> }
  teamMessageFile: { findMany: ReturnType<typeof vi.fn> }
  mtmDocument: { findMany: ReturnType<typeof vi.fn> }
  ticketAttachment: { findMany: ReturnType<typeof vi.fn> }
  mtmPhoto: { findMany: ReturnType<typeof vi.fn> }
  mtmAttendanceAttachment: { findMany: ReturnType<typeof vi.fn> }
  bookingPage: { findMany: ReturnType<typeof vi.fn> }
  eQaimeInvoice: { findMany: ReturnType<typeof vi.fn> }
  productionSpec: { findMany: ReturnType<typeof vi.fn> }
  productionOrder: { findMany: ReturnType<typeof vi.fn> }
  $executeRaw: ReturnType<typeof vi.fn>
  $executeRawUnsafe: ReturnType<typeof vi.fn>
  $transaction: ReturnType<typeof vi.fn>
}

const db = prisma as unknown as RetentionPrisma

beforeEach(() => {
  vi.resetAllMocks()
  for (const model of [
    db.mtmAgentWorkday,
    db.mtmAgentWorkdayEvent,
    db.mtmAgentLocation,
    db.mtmHrmRequest,
    db.mtmWorkCalendarDay,
    db.mtmAuditLog,
    db.workforcePolicy,
    db.workforceShiftTemplate,
    db.workforceShiftAssignment,
    db.workforceShiftDefaultAssignment,
    db.workforcePolicySnapshot,
    db.workforceShiftSnapshot,
    db.workforceWorkdayScheduleSnapshot,
    db.workforceAttendanceException,
    db.workforceTimeCorrection,
    db.workforceTimesheetApproval,
    db.workforceWorkdayReopen,
  ]) {
    model.count.mockResolvedValue(0)
  }
  db.$queryRaw.mockResolvedValue([{ count: 0 }])
  db.contractFile.findMany.mockResolvedValue([])
  db.taskAttachment.findMany.mockResolvedValue([])
  db.dealFile.findMany.mockResolvedValue([])
  db.teamMessageFile.findMany.mockResolvedValue([])
  db.mtmDocument.findMany.mockResolvedValue([])
  db.ticketAttachment.findMany.mockResolvedValue([])
  db.mtmPhoto.findMany.mockResolvedValue([])
  db.mtmAttendanceAttachment.findMany.mockResolvedValue([])
  db.bookingPage.findMany.mockResolvedValue([])
  db.organization.findMany.mockResolvedValue([])
  db.eQaimeInvoice.findMany.mockResolvedValue([])
  db.productionSpec.findMany.mockResolvedValue([])
  db.productionOrder.findMany.mockResolvedValue([])
  db.$transaction.mockImplementation(async (callback: (tx: RetentionPrisma) => unknown) => callback(db))
})

describe("Workforce tenant retention guard", () => {
  it("holds the parent fence and normalizes a late immutable-fact cascade block", async () => {
    db.organization.findUnique.mockResolvedValue({ id: "tenant-1", slug: "acme", name: "Acme" })
    db.organization.delete.mockRejectedValue(new Error("Workforce attendance exception facts cannot be deleted"))

    await expect(hardDeleteTenant("tenant-1")).rejects.toBeInstanceOf(WorkforceRetentionBlockedError)
    expect(db.$executeRaw).toHaveBeenCalledTimes(1)
    // The three declarations of a whole-tenant deletion: audit journal, event history, ERP books.
    expect(db.$executeRawUnsafe.mock.calls.map(([sql]) => sql)).toEqual([
      "SET LOCAL app.audit_log_purge = 'on'",
      "SET LOCAL app.event_history_purge = 'on'",
      "SET LOCAL app.erp_ledger_purge = 'on'",
    ])
    expect(db.organization.delete).toHaveBeenCalledTimes(1)
  })

  it.each([
    "Workforce employment history is immutable",
    "Workforce workday reopen facts are immutable",
    "Workforce site assignments are append-only",
    "Workforce immutable records cannot be DELETE",
  ])("reads «%s» as a retention block, not as a raw database error", async (message) => {
    db.organization.findUnique.mockResolvedValue({ id: "tenant-1", slug: "acme", name: "Acme" })
    db.organization.delete.mockRejectedValue(new Error(`ConnectorError { code: "55000", message: "${message}" }`))

    await expect(hardDeleteTenant("tenant-1")).rejects.toBeInstanceOf(WorkforceRetentionBlockedError)
  })

  it("declares the erasure of worked time to the database only when the administrator agreed to it", async () => {
    db.organization.findUnique.mockResolvedValue({ id: "tenant-1", slug: "acme", name: "Acme" })
    db.mtmAgentWorkday.count.mockResolvedValue(12)
    db.organization.delete.mockResolvedValue({})

    await expect(hardDeleteTenant("tenant-1")).rejects.toBeInstanceOf(WorkforceRetentionBlockedError)
    expect(db.organization.delete).not.toHaveBeenCalled()
    expect(db.$executeRawUnsafe).not.toHaveBeenCalled()

    await hardDeleteTenant("tenant-1", { eraseWorkHistory: true })
    expect(db.$executeRawUnsafe).toHaveBeenCalledWith("SET LOCAL app.work_history_purge = 'on'")
    expect(db.organization.delete).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["a date of employment", () => db.$queryRaw.mockResolvedValue([{ count: 1 }])],
    ["a reopened day", () => db.workforceWorkdayReopen.count.mockResolvedValue(1)],
  ])("asks about a tenant whose only history is %s", async (_name, arrange) => {
    db.organization.findUnique.mockResolvedValue({ id: "tenant-1", slug: "acme", name: "Acme" })
    arrange()

    await expect(hardDeleteTenant("tenant-1")).rejects.toBeInstanceOf(WorkforceRetentionBlockedError)
    expect(db.organization.delete).not.toHaveBeenCalled()
  })

  it("blocks a tenant when only a historical workday audit remains", async () => {
    db.organization.findUnique.mockResolvedValue({ id: "tenant-1", slug: "acme", name: "Acme" })
    db.mtmAuditLog.count.mockResolvedValue(1)

    await expect(hardDeleteTenant("tenant-1")).rejects.toBeInstanceOf(WorkforceRetentionBlockedError)
    expect(db.organization.delete).not.toHaveBeenCalled()
  })

  it("keeps the conservative retention fence for an otherwise unused system default profile", async () => {
    db.organization.findUnique.mockResolvedValue({ id: "tenant-1", slug: "acme", name: "Acme" })
    db.workforcePolicy.count.mockResolvedValue(1)

    await expect(hardDeleteTenant("tenant-1")).rejects.toBeInstanceOf(WorkforceRetentionBlockedError)
    expect(db.organization.delete).not.toHaveBeenCalled()
  })
  it("keeps the retention fence for a complete workday schedule snapshot", async () => {
    db.organization.findUnique.mockResolvedValue({ id: "tenant-1", slug: "acme", name: "Acme" })
    db.workforceWorkdayScheduleSnapshot.count.mockResolvedValue(1)

    await expect(hardDeleteTenant("tenant-1")).rejects.toBeInstanceOf(WorkforceRetentionBlockedError)
    expect(db.organization.delete).not.toHaveBeenCalled()
  })

  it("keeps the retention fence for an otherwise unused default-selection timeline", async () => {
    db.organization.findUnique.mockResolvedValue({ id: "tenant-1", slug: "acme", name: "Acme" })
    db.workforceShiftDefaultAssignment.count.mockResolvedValue(1)

    await expect(hardDeleteTenant("tenant-1")).rejects.toBeInstanceOf(WorkforceRetentionBlockedError)
    expect(db.organization.delete).not.toHaveBeenCalled()
  })
})
