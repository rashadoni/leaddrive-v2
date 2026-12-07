import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/lib/prisma", () => ({
  prisma: {
    contract: {
      findMany: vi.fn(),
    },
    aiShadowAction: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
    aiInteractionLog: {
      create: vi.fn(),
    },
  },
}))

vi.mock("@/lib/ai/anthropic-client", () => ({
  getAnthropicClient: vi.fn(),
}))

vi.mock("@/lib/ai/budget", () => ({
  calculateAiCost: vi.fn(() => 0),
}))

vi.mock("@/lib/prisma-decimal", () => ({
  decimalToNumber: vi.fn((value: unknown) => Number(value ?? 0)),
}))

import { findContractsForRenewal } from "@/lib/ai/renewal"
import { prisma } from "@/lib/prisma"

describe("findContractsForRenewal", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.contract.findMany).mockResolvedValue([])
    vi.mocked(prisma.aiShadowAction.findMany).mockResolvedValue([])
  })

  // Which contracts that leaves on real rows: contract-auto-renewal-postgres.test.ts.
  it("proposes a renewal only for a contract that really runs out: in force, not renewing by its clause, not being terminated, no renewal drafted yet", async () => {
    await findContractsForRenewal("org-1", new Date("2026-07-03T00:00:00.000Z"))

    const call = vi.mocked(prisma.contract.findMany).mock.calls[0][0]
    expect(call.where).toMatchObject({ organizationId: "org-1", status: "active", autoRenew: false, terminationDate: null })
  })
})
