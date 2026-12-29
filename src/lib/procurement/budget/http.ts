import { NextResponse } from "next/server"
import { z } from "zod"
import { BUDGET_STATUS, BudgetError } from "./store"

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)))
export const newBudgetSchema = z.object({
  departmentId: z.string().min(1).max(64), category: z.string().trim().max(80).default(""), start: day, end: day,
  amount: z.number().positive().max(1e12), warnPct: z.number().int().min(1).max(100).optional(), onOver: z.enum(["ask", "warn"]).optional(),
}).strict()
export const budgetChangeSchema = z.discriminatedUnion("act", [
  z.object({ act: z.literal("amount"), amount: z.number().min(0).max(1e12), reason: z.string().max(500) }).strict(),
  z.object({ act: z.literal("rule"), warnPct: z.number().int().min(1).max(100), onOver: z.enum(["ask", "warn"]) }).strict(),
  z.object({ act: z.literal("carry") }).strict(), z.object({ act: z.literal("close") }).strict(), z.object({ act: z.literal("reopen") }).strict(),
])
export const refuse = (code: string, status: number, more: Record<string, unknown> = {}) => NextResponse.json({ error: code, code, ...more }, { status })
/** The screen says a refusal in its own words by the code. */
export async function answered(run: () => Promise<Response>): Promise<Response> {
  try { return await run() } catch (error) {
    if (error instanceof BudgetError) return refuse(error.code, BUDGET_STATUS[error.code], { details: error.details })
    throw error
  }
}
