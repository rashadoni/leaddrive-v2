import { z } from "zod"

const voen = z.string().regex(/^\d{10}$/)
export const monthSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
const day = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value))
const money = z.number().int().max(10_000_000_000_00)
const id = z.string().min(1).max(80)

export const profileSchema = z.object({ ownVoen: voen, startMonth: monthSchema, openingDebt: money.min(0) }).strict()
export const paymentSchema = z.union([
  z.object({ ownVoen: voen, invoiceId: id, day, vat: money.min(1) }).strict(),
  z.object({ ownVoen: voen, invoiceId: id, bankLineId: id }).strict(),
  z.object({ ownVoen: voen, invoiceId: id, paymentId: id }).strict(),
])
export const answerSchema = z.discriminatedUnion("on", [
  z.object({ ownVoen: voen, on: z.literal("receipt"), id: z.string().regex(/^(bank|pay):.{1,80}$/), answer: z.enum(["sale_net", "sale_gross", "not_sale"]).nullable() }).strict(),
  z.object({ ownVoen: voen, on: z.literal("bank_payment"), id: z.string().regex(/^bank:.{1,80}$/), answer: z.literal("not_vat").nullable() }).strict(),
  z.object({ ownVoen: voen, on: z.literal("invoice"), id, answer: z.literal("accepted").nullable() }).strict(),
  z.object({ ownVoen: voen, on: z.literal("later"), id, month: monthSchema, answer: z.literal("later").nullable() }).strict(),
  z.object({ ownVoen: voen, on: z.literal("special"), month: monthSchema, answer: z.array(z.enum(["import", "exempt", "zero_rated", "nonresident", "private_use"])).max(5).nullable() }).strict(),
])
export const sentSchema = z.object({ ownVoen: voen, month: monthSchema, registrationNo: z.string().trim().max(40).nullish() }).strict()
export const takeBackSchema = z.object({ ownVoen: voen, month: monthSchema }).strict()
