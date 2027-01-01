import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"

// Taking the ticket's invitation is checked on a real Postgres (marketing-surveys-postgres.test.ts).
vi.mock("@/lib/surveys/invitations", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  claimTicketInvitation: vi.fn(async () => "invitation1"),
  settleInvitation: vi.fn(async () => undefined),
  surveyLink: ({ appUrl, slug }: { appUrl: string; slug: string }) => `${appUrl}/s/${slug}?i=signed`,
}))
vi.mock("@/lib/prisma", () => {
  const prismaMock = {
    $executeRaw: vi.fn().mockResolvedValue(undefined),
    $queryRaw: vi.fn().mockResolvedValue([{ max: 0 }]),
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(prismaMock)),
    ticket: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    ticketCategory: {
      findFirst: vi.fn(),
    },
    ticketClosureRequest: {
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    socialMention: { updateMany: vi.fn() },
    company: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    contact: {
      findFirst: vi.fn(),
    },
    slaPolicy: {
      findFirst: vi.fn(),
    },
    entitlement: {
      findFirst: vi.fn(),
    },
    entitlementTicketMilestone: {
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    entitlementAuditEvent: {
      create: vi.fn(),
    },
    channelConfig: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    channelMessage: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    survey: { findMany: vi.fn(async () => []) },
    task: {
      updateMany: vi.fn(),
    },
  }

  return {
    prisma: prismaMock,
    logAudit: vi.fn(),
  }
})

vi.mock("@/lib/api-auth", () => ({
  getSession: vi.fn(),
  getOrgId: vi.fn(),
  requireAuth: vi.fn(),
  isAuthError: vi.fn().mockImplementation((result: any) => result instanceof NextResponse),
}))

vi.mock("@/lib/field-filter", () => ({
  isFieldVisible: vi.fn(() => true),
  getFieldPermissions: vi.fn().mockResolvedValue([]),
  // Strict loader used by the command layer; same fixture, it only
  // differs when the table cannot be read.
  requireFieldPermissions: vi.fn().mockResolvedValue([]),
  filterEntityFields: vi.fn().mockImplementation((data: any) => data),
  filterWritableFields: vi.fn().mockImplementation((data: any) => data),
}))

vi.mock("@/lib/sharing-rules", () => ({
  applyRecordFilter: vi.fn().mockImplementation((_o: any, _u: any, _r: any, _e: any, where: any) => where),
}))

vi.mock("@/lib/workflow-engine", () => ({
  executeWorkflows: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/notifications", () => ({
  createNotification: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/auto-assign", () => ({
  autoAssignTicket: vi.fn().mockResolvedValue({ assigned: false }),
}))

vi.mock("@/lib/webhooks", () => ({
  fireWebhooks: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/contact-events", () => ({
  trackContactEvent: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/slack", () => ({
  sendSlackNotification: vi.fn().mockResolvedValue(undefined),
  formatTicketNotification: vi.fn().mockReturnValue("slack msg"),
}))

vi.mock("@/lib/whatsapp", () => ({
  sendWhatsAppMessage: vi.fn().mockResolvedValue({ success: true }),
}))

vi.mock("@/lib/survey-triggers", () => ({
  triggerSurveysOnTicketResolved: vi.fn().mockResolvedValue(undefined),
}))

import { GET, POST } from "@/app/api/v1/tickets/route"
import { GET as GET_BY_ID, PUT, DELETE, PATCH } from "@/app/api/v1/tickets/[id]/route"
import { prisma, logAudit } from "@/lib/prisma"
import { getSession, getOrgId, requireAuth } from "@/lib/api-auth"
import { autoAssignTicket } from "@/lib/auto-assign"
import { fireWebhooks } from "@/lib/webhooks"
import { executeWorkflows } from "@/lib/workflow-engine"
import { createNotification } from "@/lib/notifications"
import { systemCommentText, systemTicketComment } from "@/lib/ticketing/chat-transcript"

const SESSION = { orgId: "org-1", userId: "user-1", role: "admin", email: "a@b.com", name: "Test" }

function makeRequest(url: string, opts?: RequestInit) {
  return new Request(url, opts) as any
}

function makeParams(id: string) {
  return { params: Promise.resolve({ id }) }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked((prisma as any).$executeRaw).mockResolvedValue(undefined)
  vi.mocked((prisma as any).$queryRaw).mockResolvedValue([{ max: 0 }])
  vi.mocked((prisma as any).$transaction).mockImplementation(async (callback: (tx: unknown) => unknown) => callback(prisma))
  vi.mocked(prisma.ticketCategory.findFirst).mockResolvedValue(null)
  vi.mocked(prisma.ticketClosureRequest.updateMany).mockResolvedValue({ count: 0 } as any)
  vi.mocked(prisma.ticketClosureRequest.create).mockResolvedValue({
    id: "closure-1",
    status: "pending",
    requestedAt: new Date("2026-07-04T00:00:00.000Z"),
    dueAt: new Date("2026-07-11T00:00:00.000Z"),
    channel: null,
    recipient: null,
    confirmedAt: null,
    rejectedAt: null,
    expiredAt: null,
    canceledAt: null,
  } as any)
  vi.mocked(prisma.task.updateMany).mockResolvedValue({ count: 0 } as any)
  vi.mocked(prisma.ticketCategory.findFirst).mockImplementation(async (args: any) => {
    const slug = args?.where?.slug || "general"
    return {
      id: `cat-${slug}`,
      slug,
      name: slug,
      scope: slug === "complaint" ? "complaint" : "ticket",
      defaultPriority: null,
    } as any
  })
  vi.mocked(prisma.ticketClosureRequest.updateMany).mockResolvedValue({ count: 0 } as any)
  vi.mocked(prisma.ticketClosureRequest.create).mockResolvedValue({
    id: "closure-1",
    status: "pending",
    requestedAt: new Date(),
    dueAt: new Date(),
    channel: null,
    recipient: null,
    confirmedAt: null,
    rejectedAt: null,
    expiredAt: null,
    canceledAt: null,
  } as any)
  vi.mocked((prisma as any).entitlement.findFirst).mockResolvedValue(null)
  vi.mocked((prisma as any).entitlementTicketMilestone.findMany).mockResolvedValue([])
  vi.mocked((prisma as any).entitlementTicketMilestone.create).mockImplementation(async (args: any) => ({
    id: `tm-${args.data.definitionId}`,
    ...args.data,
  }))
  vi.mocked((prisma as any).entitlementTicketMilestone.updateMany).mockResolvedValue({ count: 0 } as any)
  vi.mocked((prisma as any).entitlementAuditEvent.create).mockResolvedValue({ id: "audit-1" } as any)
})

// ---------------------------------------------------------------------------
// GET /api/v1/tickets
// ---------------------------------------------------------------------------
describe("GET /api/v1/tickets", () => {
  it("returns 401 when no orgId", async () => {
    vi.mocked(getSession).mockResolvedValue(null)
    vi.mocked(getOrgId).mockResolvedValue(null as any)
    vi.mocked(getSession).mockResolvedValue(null as any)

    const res = await GET(makeRequest("http://localhost/api/v1/tickets"))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toBe("Unauthorized")
  })

  it("returns tickets with pagination defaults", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    const mockTickets = [{ id: "tk1", subject: "Help", companyId: null, assignedTo: null }]
    vi.mocked(prisma.ticket.findMany).mockResolvedValue(mockTickets as any)
    vi.mocked(prisma.ticket.count).mockResolvedValue(1)

    const res = await GET(makeRequest("http://localhost/api/v1/tickets"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.tickets).toHaveLength(1)
    expect(body.data.total).toBe(1)
    expect(body.data.page).toBe(1)
    expect(body.data.limit).toBe(50)
  })

  it("applies status and companyId filters", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([])
    vi.mocked(prisma.ticket.count).mockResolvedValue(0)

    await GET(makeRequest("http://localhost/api/v1/tickets?status=open&companyId=comp-1"))

    const call = vi.mocked(prisma.ticket.findMany).mock.calls[0][0] as any
    expect(call.where.status).toBe("open")
    expect(call.where.companyId).toBe("comp-1")
  })

  it("searches on the server, resolving company and assignee names to ids", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([])
    vi.mocked(prisma.ticket.count).mockResolvedValue(0)
    vi.mocked(prisma.company.findMany).mockResolvedValueOnce([{ id: "comp-zeta" }] as any)
    vi.mocked(prisma.user.findMany).mockResolvedValueOnce([{ id: "user-ayla" }] as any)

    // `search` is what the task "link a ticket" picker sends; it used to be ignored.
    const res = await GET(makeRequest("http://localhost/api/v1/tickets?search=zeta&limit=10"))
    expect(res.status).toBe(200)

    expect(vi.mocked(prisma.company.findMany).mock.calls[0][0]).toMatchObject({
      where: { organizationId: "org-1", name: { contains: "zeta", mode: "insensitive" } },
    })
    const call = vi.mocked(prisma.ticket.findMany).mock.calls[0][0] as any
    expect(call.take).toBe(10)
    expect(call.where.AND[0]).toMatchObject({ organizationId: "org-1" })
    const alternatives = call.where.AND[1].OR as Record<string, unknown>[]
    expect(alternatives).toContainEqual({ ticketNumber: { contains: "zeta", mode: "insensitive" } })
    expect(alternatives).toContainEqual({ companyId: { in: ["comp-zeta"] } })
    expect(alternatives).toContainEqual({ assignedTo: { in: ["user-ayla"] } })
    // The total next to the result count is the number of matches, not the page.
    expect(vi.mocked(prisma.ticket.count).mock.calls[0][0]).toEqual({ where: call.where })
  })

  it("returns whole-queue counters that a search on the same request does not change", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([])
    vi.mocked(prisma.ticket.count).mockImplementation((async (args: any) => {
      const text = JSON.stringify(args.where)
      if (text.includes("contains")) return 0 // the searched page total
      if (text.includes("escalationLevel")) return 5
      if (text.includes("slaDueAt")) return 4
      if (text.includes('"assignedTo"')) return 3
      if (text.includes('"status":"new"')) return 2
      return 1
    }) as any)

    const res = await GET(makeRequest("http://localhost/api/v1/tickets?scope=active&q=nothing-matches&counts=1"))
    const body = await res.json()

    expect(body.data.total).toBe(0)
    expect(body.data.queueCounts).toEqual({ open: 1, new: 2, unassigned: 3, slaBreached: 4, escalated: 5 })
    const countWheres = vi.mocked(prisma.ticket.count).mock.calls.map((call) => JSON.stringify((call[0] as any).where))
    expect(countWheres.filter((where) => where.includes("nothing-matches"))).toHaveLength(1)
  })

  it("leaves the counters out unless they are asked for and caps the page size", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked(prisma.ticket.findMany).mockResolvedValue([])
    vi.mocked(prisma.ticket.count).mockResolvedValue(0)

    const res = await GET(makeRequest("http://localhost/api/v1/tickets?limit=999999"))
    const body = await res.json()

    expect(body.data.queueCounts).toBeUndefined()
    expect((vi.mocked(prisma.ticket.findMany).mock.calls[0][0] as any).take).toBe(500)
    expect(prisma.ticket.count).toHaveBeenCalledTimes(1)
  })

  it("resolves companyName and assigneeName", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    const mockTickets = [{ id: "tk1", subject: "X", companyId: "c1", assignedTo: "u1" }]
    vi.mocked(prisma.ticket.findMany).mockResolvedValue(mockTickets as any)
    vi.mocked(prisma.ticket.count).mockResolvedValue(1)
    vi.mocked(prisma.company.findMany).mockResolvedValue([{ id: "c1", name: "Acme" }] as any)
    vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: "u1", name: "Agent", email: "a@b.com" }] as any)

    const res = await GET(makeRequest("http://localhost/api/v1/tickets"))
    const body = await res.json()
    expect(body.data.tickets[0].companyName).toBe("Acme")
    expect(body.data.tickets[0].assigneeName).toBe("Agent")
  })

  it("returns 500 on database error", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked(prisma.ticket.findMany).mockRejectedValue(new Error("DB down"))

    const res = await GET(makeRequest("http://localhost/api/v1/tickets"))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe("Internal server error")
  })
})

// ---------------------------------------------------------------------------
// POST /api/v1/tickets
// ---------------------------------------------------------------------------
describe("POST /api/v1/tickets", () => {
  it("returns 401 when no orgId", async () => {
    vi.mocked(getSession).mockResolvedValue(null)
    vi.mocked(getOrgId).mockResolvedValue(null as any)
    vi.mocked(getSession).mockResolvedValue(null as any)

    const res = await POST(makeRequest("http://localhost/api/v1/tickets", {
      method: "POST",
      body: JSON.stringify({ subject: "Test" }),
    }))
    expect(res.status).toBe(401)
  })

  it("returns 400 when subject is missing", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)

    const res = await POST(makeRequest("http://localhost/api/v1/tickets", {
      method: "POST",
      body: JSON.stringify({}),
    }))
    expect(res.status).toBe(400)
  })

  it("creates ticket with auto-generated ticket number", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked((prisma as any).$queryRaw).mockResolvedValueOnce([{ max: 3 }])
    const created = { id: "tk-new", organizationId: "org-1", subject: "New", ticketNumber: "TK-0004", priority: "medium", status: "new", category: "general", assignedTo: null, contactId: null }
    vi.mocked(prisma.ticket.create).mockResolvedValue(created as any)

    const res = await POST(makeRequest("http://localhost/api/v1/tickets", {
      method: "POST",
      body: JSON.stringify({ subject: "New" }),
    }))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.id).toBe("tk-new")

    const createCall = vi.mocked(prisma.ticket.create).mock.calls[0][0] as any
    expect(createCall.data.ticketNumber).toBe("TK-0004")
    expect((prisma as any).$executeRaw).toHaveBeenCalled()
  })

  it("retries ticket creation when the generated ticket number races another writer", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked((prisma as any).$queryRaw)
      .mockResolvedValueOnce([{ max: 3 }])
      .mockResolvedValueOnce([{ max: 4 }])
    const conflict = new Prisma.PrismaClientKnownRequestError("Ticket number exists", {
      code: "P2002",
      clientVersion: "test",
      meta: { target: ["organizationId", "ticketNumber"] },
    })
    vi.mocked(prisma.ticket.create)
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({
        id: "tk-retry",
        organizationId: "org-1",
        subject: "Retry",
        ticketNumber: "TK-0005",
        priority: "medium",
        status: "new",
        category: "general",
        assignedTo: null,
        contactId: null,
      } as any)

    const res = await POST(makeRequest("http://localhost/api/v1/tickets", {
      method: "POST",
      body: JSON.stringify({ subject: "Retry" }),
    }))

    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.data.ticketNumber).toBe("TK-0005")
    expect(prisma.ticket.create).toHaveBeenCalledTimes(2)
    expect((vi.mocked(prisma.ticket.create).mock.calls[1][0] as any).data.ticketNumber).toBe("TK-0005")
  })

  it("auto-assigns ticket when no assignedTo provided", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    const created = { id: "tk-aa", organizationId: "org-1", subject: "Auto", ticketNumber: "TK-0001", priority: "medium", status: "new", category: "technical", assignedTo: null, contactId: null }
    vi.mocked(prisma.ticket.create).mockResolvedValue(created as any)
    vi.mocked(autoAssignTicket).mockResolvedValue({ assigned: true, agentId: "agent-1", agentName: "Agent", queueName: "Q1" } as any)
    vi.mocked(prisma.ticket.findFirst).mockResolvedValue({ ...created, assignedTo: "agent-1" } as any)

    await POST(makeRequest("http://localhost/api/v1/tickets", {
      method: "POST",
      body: JSON.stringify({ subject: "Auto", category: "technical" }),
    }))

    expect(autoAssignTicket).toHaveBeenCalledWith("tk-aa", "org-1", "technical")
  })

  it("fires webhooks and notifications on creation", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    const created = { id: "tk-n", organizationId: "org-1", subject: "Notif", ticketNumber: "TK-0001", priority: "critical", status: "new", category: "general", assignedTo: "user-2", contactId: null }
    vi.mocked(prisma.ticket.create).mockResolvedValue(created as any)

    await POST(makeRequest("http://localhost/api/v1/tickets", {
      method: "POST",
      body: JSON.stringify({ subject: "Notif", priority: "critical", assignedTo: "user-2" }),
    }))

    expect(fireWebhooks).toHaveBeenCalledWith("org-1", "ticket.created", expect.objectContaining({ id: "tk-n" }))
    expect(createNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: "error",
      userId: "user-2",
    }))
  })

  it("applies SLA due dates from slaPolicy", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked(prisma.slaPolicy.findFirst).mockResolvedValue({
      id: "sla-1", name: "Standard", resolutionHours: 24, firstResponseHours: 4, priority: "medium", isActive: true,
    } as any)
    const created = { id: "tk-sla", organizationId: "org-1", subject: "SLA Test", ticketNumber: "TK-0001", priority: "medium", status: "new", category: "general", assignedTo: null, contactId: null }
    vi.mocked(prisma.ticket.create).mockResolvedValue(created as any)

    await POST(makeRequest("http://localhost/api/v1/tickets", {
      method: "POST",
      body: JSON.stringify({ subject: "SLA Test" }),
    }))

    const createCall = vi.mocked(prisma.ticket.create).mock.calls[0][0] as any
    expect(createCall.data.slaDueAt).toBeInstanceOf(Date)
    expect(createCall.data.slaFirstResponseDueAt).toBeInstanceOf(Date)
    expect(createCall.data.slaPolicyName).toBe("Standard")
  })

  it("creates entitlement milestones for tickets covered by an active company support term", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    const createdAt = new Date("2026-07-04T08:00:00.000Z")
    vi.mocked((prisma as any).entitlement.findFirst).mockResolvedValue({
      id: "ent-1",
      supportLevel: "premium",
      milestoneDefinitions: [
        {
          id: "def-first-all",
          type: "first_response",
          name: "First response",
          severityTier: null,
          dueWithinSeconds: 4 * 60 * 60,
          isRequired: true,
        },
        {
          id: "def-first-critical",
          type: "first_response",
          name: "Critical first response",
          severityTier: "critical",
          dueWithinSeconds: 30 * 60,
          isRequired: true,
        },
        {
          id: "def-resolution",
          type: "resolution",
          name: "Resolution",
          severityTier: null,
          dueWithinSeconds: 24 * 60 * 60,
          isRequired: true,
        },
      ],
    } as any)
    vi.mocked(prisma.ticket.create).mockResolvedValue({
      id: "tk-ent",
      organizationId: "org-1",
      subject: "Entitled",
      ticketNumber: "TK-0001",
      priority: "critical",
      status: "new",
      category: "general",
      assignedTo: null,
      contactId: null,
      companyId: "comp-1",
      createdAt,
    } as any)

    // Команда проверяет, что компания — своей организации (до SLA).
    vi.mocked(prisma.company.findFirst).mockResolvedValueOnce({ id: "comp-1" } as any)
    const res = await POST(makeRequest("http://localhost/api/v1/tickets", {
      method: "POST",
      body: JSON.stringify({ subject: "Entitled", priority: "critical", companyId: "comp-1" }),
    }))

    expect(res.status).toBe(201)
    expect((prisma as any).entitlement.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        organizationId: "org-1",
        companyId: "comp-1",
        status: "active",
      }),
    }))
    const milestoneCreates = vi.mocked((prisma as any).entitlementTicketMilestone.create).mock.calls
    expect(milestoneCreates).toHaveLength(2)
    expect(milestoneCreates.map(([call]: any[]) => call.data.definitionId)).toEqual([
      "def-first-critical",
      "def-resolution",
    ])
    expect(milestoneCreates[0][0].data.dueAt).toEqual(new Date("2026-07-04T08:30:00.000Z"))
    expect((prisma as any).entitlementAuditEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        eventType: "milestone_started",
        milestoneId: "tm-def-first-critical",
      }),
    }))
  })
})

// ---------------------------------------------------------------------------
// GET /api/v1/tickets/:id
// ---------------------------------------------------------------------------
describe("GET /api/v1/tickets/:id", () => {
  it("returns 401 when no orgId", async () => {
    vi.mocked(getSession).mockResolvedValue(null)
    vi.mocked(getOrgId).mockResolvedValue(null as any)
    vi.mocked(getSession).mockResolvedValue(null as any)

    const res = await GET_BY_ID(makeRequest("http://localhost/api/v1/tickets/tk1"), makeParams("tk1"))
    expect(res.status).toBe(401)
  })

  it("returns ticket with enriched comments", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    const ticket = {
      id: "tk1", subject: "Issue", organizationId: "org-1",
      companyId: "c1", contactId: "ct1", assignedTo: "u1", createdBy: "u1",
      comments: [{ id: "cm1", userId: "u1", createdAt: new Date() }],
      closureRequests: [],
      entitlementMilestones: [],
    }
    vi.mocked(prisma.ticket.findFirst).mockResolvedValue(ticket as any)
    vi.mocked(prisma.user.findMany).mockResolvedValue([{ id: "u1", name: "Agent", email: "a@b.com" }] as any)
    vi.mocked(prisma.company.findFirst).mockResolvedValue({ id: "c1", name: "Acme" } as any)
    vi.mocked(prisma.contact.findFirst).mockResolvedValue({ id: "ct1", fullName: "John", email: "j@b.com", preferredLanguage: "az" } as any)

    const res = await GET_BY_ID(makeRequest("http://localhost/api/v1/tickets/tk1"), makeParams("tk1"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.companyName).toBe("Acme")
    expect(body.data.assigneeName).toBe("Agent")
    expect(body.data.comments[0].userName).toBe("Agent")
    expect(body.data.contactPreferredLanguage).toBe("az")
    expect(prisma.contact.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "ct1" },
      select: expect.objectContaining({ preferredLanguage: true }),
    }))
  })

  it("names the customer only on what the customer wrote, not on what the product wrote itself", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked(prisma.ticket.findFirst).mockResolvedValue({
      id: "tk1", subject: "Issue", organizationId: "org-1",
      companyId: null, contactId: "ct1", assignedTo: null, createdBy: null,
      comments: [
        { id: "cm1", userId: null, comment: "Where is my order?", createdAt: new Date() },
        // The AI auto-actions cron's acknowledgement, as it stores it.
        { id: "cm2", userId: null, comment: systemTicketComment("We have received your request TK-0001. A specialist will respond within 2h. Thank you for your patience."), createdAt: new Date() },
        // The same acknowledgement written before the cron marked it.
        { id: "cm3", userId: null, comment: "We have received your request TK-0001. A specialist will respond within 2h. Thank you for your patience.", createdAt: new Date() },
      ],
      closureRequests: [],
      entitlementMilestones: [],
    } as any)
    vi.mocked(prisma.user.findMany).mockResolvedValue([] as any)
    vi.mocked(prisma.contact.findFirst).mockResolvedValue({ id: "ct1", fullName: "John", email: "j@b.com", preferredLanguage: "en" } as any)

    const res = await GET_BY_ID(makeRequest("http://localhost/api/v1/tickets/tk1"), makeParams("tk1"))
    expect(res.status).toBe(200)
    const comments = (await res.json()).data.comments as Array<{ id: string; comment: string; userName: string | null }>
    expect(comments.map((c) => c.userName)).toEqual(["John", null, null])
    // The page shows these under «System», with the text the cron meant.
    expect(comments.slice(1).map((c) => systemCommentText(c.comment))).toEqual([
      "We have received your request TK-0001. A specialist will respond within 2h. Thank you for your patience.",
      "We have received your request TK-0001. A specialist will respond within 2h. Thank you for your patience.",
    ])
  })

  it("returns 404 when ticket not found", async () => {
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked(prisma.ticket.findFirst).mockResolvedValue(null)

    const res = await GET_BY_ID(makeRequest("http://localhost/api/v1/tickets/nope"), makeParams("nope"))
    expect(res.status).toBe(404)
  })
})

// ---------------------------------------------------------------------------
// PUT /api/v1/tickets/:id
// ---------------------------------------------------------------------------
describe("PUT /api/v1/tickets/:id", () => {
  it("returns auth error when requireAuth fails", async () => {
    vi.mocked(requireAuth).mockResolvedValue(
      NextResponse.json({ error: "Unauthorized" }, { status: 401 }) as any
    )

    const res = await PUT(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "PUT", body: JSON.stringify({ subject: "X" }) }),
      makeParams("tk1")
    )
    expect(res.status).toBe(401)
  })

  it("returns 404 when ticket not found", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1" } as any)
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    vi.mocked(prisma.ticket.findFirst).mockResolvedValue(null)

    const res = await PUT(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "PUT", body: JSON.stringify({ subject: "X" }) }),
      makeParams("tk1")
    )
    expect(res.status).toBe(404)
  })

  it("updates ticket and sets resolvedAt on status=resolved", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1" } as any)
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    const original = { id: "tk1", subject: "Old", status: "open", priority: "medium", organizationId: "org-1", tags: [] }
    vi.mocked(prisma.ticket.findFirst)
      .mockResolvedValueOnce(original as any)
      .mockResolvedValueOnce({ ...original, status: "resolved", resolvedAt: new Date() } as any)
    vi.mocked(prisma.ticket.updateMany).mockResolvedValue({ count: 1 } as any)

    const res = await PUT(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "PUT", body: JSON.stringify({ status: "resolved" }) }),
      makeParams("tk1")
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)

    const updateCall = vi.mocked(prisma.ticket.updateMany).mock.calls[0][0] as any
    expect(updateCall.data.resolvedAt).toBeInstanceOf(Date)
  })

  it("stores the card stopwatch without treating it as an edit of the ticket", async () => {
    // Leaving a ticket page sends its stopwatch reading. It used to be dropped
    // by the schema while the request still wrote an audit entry, ran the
    // "ticket updated" workflows and fired the webhook — on every page view.
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1" } as any)
    vi.mocked(prisma.ticket.updateMany).mockResolvedValue({ count: 1 } as any)

    const res = await PUT(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "PUT", body: JSON.stringify({ handleTimeSeconds: 95 }) }),
      makeParams("tk1")
    )

    expect(res.status).toBe(200)
    expect(vi.mocked(prisma.ticket.updateMany).mock.calls).toEqual([[{
      where: { id: "tk1", organizationId: "org-1", handleTimeSeconds: { lt: 95 } },
      data: { handleTimeSeconds: 95 },
    }]])
    expect(prisma.ticket.findFirst).not.toHaveBeenCalled()
    expect(fireWebhooks).not.toHaveBeenCalled()
    expect(executeWorkflows).not.toHaveBeenCalled()
    expect(logAudit).not.toHaveBeenCalled()
  })

  it("does not take a stopwatch reading mixed with real changes as stopwatch-only", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1" } as any)
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    const original = { id: "tk1", subject: "Old", status: "open", priority: "medium", organizationId: "org-1", tags: [] }
    vi.mocked(prisma.ticket.findFirst)
      .mockResolvedValueOnce(original as any)
      .mockResolvedValueOnce({ ...original, status: "resolved" } as any)
    vi.mocked(prisma.ticket.updateMany).mockResolvedValue({ count: 1 } as any)

    const res = await PUT(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "PUT", body: JSON.stringify({ handleTimeSeconds: 95, status: "resolved" }) }),
      makeParams("tk1")
    )

    expect(res.status).toBe(200)
    expect((vi.mocked(prisma.ticket.updateMany).mock.calls[0][0] as any).data.status).toBe("resolved")
    expect(fireWebhooks).toHaveBeenCalled()
  })

  it("increments escalationLevel when priority changed to critical", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1" } as any)
    vi.mocked(getSession).mockResolvedValue(SESSION as any)
    const original = { id: "tk1", subject: "Esc", status: "open", priority: "high", escalationLevel: 1, organizationId: "org-1", tags: [] }
    vi.mocked(prisma.ticket.findFirst)
      .mockResolvedValueOnce(original as any)
      .mockResolvedValueOnce({ ...original, priority: "critical", escalationLevel: 2 } as any)
    vi.mocked(prisma.ticket.updateMany).mockResolvedValue({ count: 1 } as any)

    await PUT(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "PUT", body: JSON.stringify({ priority: "critical" }) }),
      makeParams("tk1")
    )

    const updateCall = vi.mocked(prisma.ticket.updateMany).mock.calls[0][0] as any
    expect(updateCall.data.escalationLevel).toBe(2)
    expect(updateCall.data.lastEscalatedAt).toBeInstanceOf(Date)
  })
})

// ---------------------------------------------------------------------------
// DELETE /api/v1/tickets/:id
// ---------------------------------------------------------------------------
describe("DELETE /api/v1/tickets/:id", () => {
  it("returns auth error when requireAuth fails", async () => {
    vi.mocked(requireAuth).mockResolvedValue(
      NextResponse.json({ error: "Forbidden" }, { status: 403 }) as any
    )

    const res = await DELETE(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "DELETE" }),
      makeParams("tk1")
    )
    expect(res.status).toBe(403)
  })

  it("deletes a ticket successfully", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1" } as any)
    vi.mocked(prisma.ticket.findFirst).mockResolvedValue({ subject: "Gone" } as any)
    vi.mocked(prisma.ticket.deleteMany).mockResolvedValue({ count: 1 } as any)

    const res = await DELETE(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "DELETE" }),
      makeParams("tk1")
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.deleted).toBe("tk1")
    expect(fireWebhooks).toHaveBeenCalledWith("org-1", "ticket.deleted", expect.objectContaining({ id: "tk1" }))
  })

  it("returns 404 when ticket not found for deletion", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1" } as any)
    vi.mocked(prisma.ticket.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.ticket.deleteMany).mockResolvedValue({ count: 0 } as any)

    const res = await DELETE(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "DELETE" }),
      makeParams("tk1")
    )
    expect(res.status).toBe(404)
  })
})

// ---------------------------------------------------------------------------
// PATCH /api/v1/tickets/:id (auto-assign)
// ---------------------------------------------------------------------------
describe("PATCH /api/v1/tickets/:id", () => {
  it("auto-assigns a ticket via skill-based routing", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1" } as any)
    vi.mocked(prisma.ticket.findFirst).mockResolvedValue({ id: "tk1", category: "technical", organizationId: "org-1" } as any)
    vi.mocked(autoAssignTicket).mockResolvedValue({ assigned: true, agentId: "agent-1", agentName: "Bob", queueName: "Tech" } as any)

    const res = await PATCH(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "PATCH" }),
      makeParams("tk1")
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.assignedTo).toBe("agent-1")
    expect(body.data.assigneeName).toBe("Bob")
  })

  it("returns 400 when no agents available", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1" } as any)
    vi.mocked(prisma.ticket.findFirst).mockResolvedValue({ id: "tk1", category: "general", organizationId: "org-1" } as any)
    vi.mocked(autoAssignTicket).mockResolvedValue({ assigned: false } as any)

    const res = await PATCH(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "PATCH" }),
      makeParams("tk1")
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe("No available agents")
  })

  it("returns 404 when ticket not found for auto-assign", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ orgId: "org-1" } as any)
    vi.mocked(prisma.ticket.findFirst).mockResolvedValue(null)

    const res = await PATCH(
      makeRequest("http://localhost/api/v1/tickets/tk1", { method: "PATCH" }),
      makeParams("tk1")
    )
    expect(res.status).toBe(404)
  })
})


describe("WhatsApp ticket notification choices", () => {
  it.each([false, true])("uses the selected sender and honors explicit off=%s", async (off) => {
    const { sendWhatsAppMessage } = await import("@/lib/whatsapp")
    vi.mocked(requireAuth).mockResolvedValue(SESSION as never)
    vi.mocked(getSession).mockResolvedValue(SESSION as never)
    const original = { id: "tkwa", ticketNumber: "TK-1", subject: "Help", description: "+994501234567", contactId: null,
      status: "open", priority: "medium", organizationId: "org-1", tags: ["whatsapp"] }
    vi.mocked(prisma.ticket.findFirst).mockResolvedValueOnce(original as never).mockResolvedValueOnce({ ...original, status: "in_progress" } as never)
    vi.mocked(prisma.ticket.updateMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.channelMessage.findMany).mockResolvedValue([{ channelConfigId: "wa_b" }] as never)
    vi.mocked(prisma.channelConfig.findFirst).mockResolvedValue({ id: "wa_b", settings: { whatsappTicketStatusTemplates: off ? {} : { in_progress: "progress_b" }, whatsappTicketStatusTemplateLanguages: { in_progress: "ru" } } } as never)
    const res = await PUT(makeRequest("http://localhost/api/v1/tickets/tkwa", { method: "PUT", body: JSON.stringify({ status: "in_progress" }) }), makeParams("tkwa"))
    expect(res.status).toBe(200)
    await vi.waitFor(() => expect(prisma.channelConfig.findFirst).toHaveBeenCalledWith(expect.objectContaining({ select: { settings: true } })))
    if (off) expect(sendWhatsAppMessage).not.toHaveBeenCalled()
    else await vi.waitFor(() => expect(sendWhatsAppMessage).toHaveBeenCalledWith(expect.objectContaining({ channelConfigId: "wa_b", templateName: "progress_b", templateLanguage: "ru" })))
  })

  it.each([
    { settings: { whatsappTicketStatusTemplates: { resolved: "resolved_b" } }, embedded: false, label: "status template without a survey link" },
    { settings: { whatsappSurveyTemplate: "" }, embedded: false, label: "explicit survey off" },
    { settings: { whatsappSurveyTemplate: "survey_b" }, embedded: false, label: "separate survey template" },
    { settings: {}, embedded: true, label: "legacy session-text survey" },
  ])("does not suppress or bypass the survey sender for $label", async ({ settings, embedded }) => {
    const { sendWhatsAppMessage } = await import("@/lib/whatsapp")
    const { triggerSurveysOnTicketResolved } = await import("@/lib/survey-triggers")
    vi.mocked(requireAuth).mockResolvedValue(SESSION as never)
    vi.mocked(getSession).mockResolvedValue(SESSION as never)
    const original = { id: "tkwa", ticketNumber: "TK-1", subject: "Help", description: "+994501234567", contactId: null,
      status: "open", priority: "medium", organizationId: "org-1", tags: ["whatsapp"] }
    vi.mocked(prisma.ticket.findFirst).mockResolvedValueOnce(original as never).mockResolvedValueOnce({ ...original, status: "resolved" } as never)
    vi.mocked(prisma.ticket.updateMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.channelMessage.findMany).mockResolvedValue([{ channelConfigId: "wa_b" }] as never)
    vi.mocked(prisma.channelConfig.findFirst).mockResolvedValue({ id: "wa_b", settings } as never)
    vi.mocked(prisma.survey.findMany).mockResolvedValue([
      { id: "survey0", name: "After a deal", publicSlug: "deal", triggers: { afterDealWon: true } },
      { id: "survey1", name: "Rate this service", publicSlug: "rating", triggers: { afterTicketResolve: true } },
    ] as never)
    const res = await PUT(makeRequest("http://localhost/api/v1/tickets/tkwa", { method: "PUT", body: JSON.stringify({ status: "resolved" }) }), makeParams("tkwa"))
    expect(res.status).toBe(200)
    await vi.waitFor(() => expect(triggerSurveysOnTicketResolved).toHaveBeenCalledWith("org-1", expect.objectContaining({ id: "tkwa" }), { skipWhatsAppChannel: embedded }))
    expect(sendWhatsAppMessage).toHaveBeenCalledTimes(1)
    const message = vi.mocked(sendWhatsAppMessage).mock.calls[0][0]
    expect(message.channelConfigId).toBe("wa_b")
    expect(message.message.includes("/s/rating?")).toBe(embedded)
  })

  it.each([false, true])("closure confirmation does not switch business numbers (ambiguous=%s)", async (ambiguous) => {
    const { sendWhatsAppMessage } = await import("@/lib/whatsapp")
    vi.mocked(requireAuth).mockResolvedValue(SESSION as never)
    vi.mocked(getSession).mockResolvedValue(SESSION as never)
    const original = { id: "tkwa", ticketNumber: "TK-1", subject: "Help", contactId: null,
      status: "open", priority: "medium", organizationId: "org-1", tags: [] }
    vi.mocked(prisma.ticket.findFirst).mockResolvedValueOnce(original as never).mockResolvedValueOnce({ ...original, status: "resolved" } as never)
    vi.mocked(prisma.ticket.updateMany).mockResolvedValue({ count: 1 } as never)
    vi.mocked(prisma.ticketClosureRequest.create).mockResolvedValue({ id: "close_wa", status: "pending", channel: "whatsapp", recipient: "+994501234567" } as never)
    vi.mocked(prisma.channelMessage.findMany).mockResolvedValue((ambiguous ? [{ channelConfigId: "wa_a" }, { channelConfigId: "wa_b" }] : [{ channelConfigId: "wa_b" }]) as never)
    vi.mocked(prisma.channelConfig.findFirst).mockResolvedValue({ id: "wa_b" } as never)
    const res = await PUT(makeRequest("http://localhost/api/v1/tickets/tkwa", { method: "PUT", body: JSON.stringify({ status: "resolved" }) }), makeParams("tkwa"))
    expect(res.status).toBe(200)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(prisma.channelMessage.findMany).toHaveBeenCalledTimes(1)
    if (ambiguous) expect(sendWhatsAppMessage).not.toHaveBeenCalled()
    else expect(sendWhatsAppMessage).toHaveBeenCalledWith(expect.objectContaining({ channelConfigId: "wa_b", forceText: true, to: "+994501234567" }))
  })
})
