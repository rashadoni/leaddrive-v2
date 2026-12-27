import { prisma } from "@/lib/prisma"
import { z } from "zod"
import { Refused, changesOf, defineTool, line, lines, pickNamed, sendAsPerson, text } from "./write-kit"

/**
 * The rewards of the loyalty program, prepared switched off: members see a reward on their card the moment it is on, so
 * switching it on is a button of the CRM. Points are never moved from here: they pay at the till, and with the company's
 * messages on the customer hears of every movement in WhatsApp.
 */

const needs = { permission: "loyalty", section: "loyalty" } as const
const made = (id: string) => ({ type: "loyalty_reward", id, href: "/loyalty/builder" })
const cost = z.number().int().min(1).max(100_000_000)
const stock = z.number().int().min(0).max(1_000_000)
const stockText = (limit: number | null | undefined) => limit === undefined ? undefined : limit === null ? "no limit" : String(limit)

const createReward = defineTool({
  title: "Create a loyalty reward", needs,
  description: "Add a reward to the loyalty program: what a member gets and for how many points. It is created switched off; a person switches it on in the CRM.",
  input: z.strictObject({ name: line(100), pointsCost: cost, description: line(500).optional(), stockLimit: stock.optional() }),
  properties: {
    name: text("What the member gets"), pointsCost: { type: "integer", description: "How many points it takes" }, description: text("A few words for the member"),
    stockLimit: { type: "integer", description: "How many there are; left out — no limit" },
  },
  required: ["name", "pointsCost"],
  prepare: async (person, input) => {
    const same = await prisma.loyaltyReward.findFirst({ where: { organizationId: person.orgId, name: { equals: input.name, mode: "insensitive" } }, select: { id: true } })
    const body = { ...input, isActive: false }
    return {
      shown: lines({ reward: input.name, points: String(input.pointsCost), description: input.description, "how many": stockText(input.stockLimit ?? null), state: "switched off" }),
      warning: `${same ? "A reward with this name is already there. " : ""}Members do not see it until it is switched on in the CRM.`,
      payload: body,
      make: async () => {
        const { reward } = await sendAsPerson(person, "POST", "/api/v1/loyalty-rewards", async () => (await import("@/app/api/v1/loyalty-rewards/route")).POST, { body }) as { reward: { id: string } }
        return made(reward.id)
      },
    }
  },
})

type Reward = { id: string; name: string; description: string | null; pointsCost: number; stockLimit: number | null; isActive: boolean }

const updateReward = defineTool({
  title: "Change a loyalty reward", needs,
  description: "Change a reward that is switched off, or switch one off. A reward members already see is changed in the CRM, and switching one on is done there too.",
  input: z.strictObject({ reward: line(200), name: line(100).optional(), pointsCost: cost.optional(), description: line(500).optional(), stockLimit: stock.nullable().optional(), switchOff: z.literal(true).optional() })
    .refine((input) => input.switchOff ? Object.keys(input).length === 2 : Object.keys(input).length > 1, "Name what to change; switchOff goes alone"),
  properties: {
    reward: text("Its name or id, from loyalty-rewards"), name: text("New name"), pointsCost: { type: "integer" }, description: text("Replaces the old one"),
    stockLimit: { type: ["integer", "null"], description: "How many there are; null — no limit" }, switchOff: { type: "boolean", enum: [true], description: "true — members stop seeing it" },
  },
  required: ["reward"],
  prepare: async (person, input) => {
    const rewards: Reward[] = await prisma.loyaltyReward.findMany({
      where: { organizationId: person.orgId }, orderBy: { name: "asc" }, select: { id: true, name: true, description: true, pointsCost: true, stockLimit: true, isActive: true },
    })
    const row = pickNamed(rewards, input.reward, (one) => [one.name, one.id], "reward", (one) => one.name)
    if (!input.switchOff && row.isActive) throw new Refused("Members already see this reward: it is changed in the CRM. From here it can only be switched off.")
    const { switchOff } = input
    const body = switchOff ? { isActive: false } : { name: input.name, pointsCost: input.pointsCost, description: input.description, stockLimit: input.stockLimit }
    const shown = changesOf({
      name: [row.name, input.name], points: [String(row.pointsCost), input.pointsCost === undefined ? undefined : String(input.pointsCost)], description: [row.description, input.description],
      "how many": [stockText(row.stockLimit), stockText(input.stockLimit)], state: [row.isActive ? "members see it" : "switched off", switchOff ? "switched off" : undefined],
    })
    return {
      shown: { reward: row.name, ...shown }, version: JSON.stringify(row), payload: { reward: row.id, ...body },
      warning: switchOff ? "Members can no longer choose it. It is switched on again only in the CRM." : undefined,
      make: async () => {
        await sendAsPerson(person, "PATCH", `/api/v1/loyalty-rewards/${row.id}`, async () => (await import("@/app/api/v1/loyalty-rewards/[id]/route")).PATCH, { params: { id: row.id }, body })
        return made(row.id)
      },
    }
  },
})

export const LOYALTY_TOOLS = { create_reward: createReward, update_reward: updateReward }
