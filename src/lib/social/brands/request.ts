import { NextResponse } from "next/server"
import { z } from "zod"
import { MONITORING_SCENARIO_PLATFORMS } from "@/lib/social/monitoring-scenarios"
import { MAX_NOT, MAX_PAGES, MAX_WORD_LENGTH } from "./model"
import { BrandError } from "./store"

const word = z.string().trim().min(1).max(MAX_WORD_LENGTH).refine((value) => /[\p{L}\p{N}]/u.test(value))
/** The lists are wider than the screen lets a person fill: a brand made before it must still be saved. */
export const brandSchema = z.object({
  name: word,
  words: z.array(word).max(80),
  not: z.array(word).max(MAX_NOT * 2),
  pages: z.array(z.string().trim().min(1).max(500)).max(MAX_PAGES * 5),
  places: z.array(z.enum(MONITORING_SCENARIO_PLATFORMS)).min(1).max(8),
  comments: z.boolean(),
  newsWatch: z.boolean().optional(),
  newsHomeOnly: z.boolean().optional(),
  newsLink: z.string().trim().min(1).max(1000).nullable().optional(),
}).strict()

const STATUS: Record<BrandError["code"], number> = { NOT_FOUND: 404, STALE: 409, EXISTS: 409, PAGE_TAKEN: 409, PAGE: 400, NEWS_LINK: 400, NOT_IS_WORD: 400 }

export function refused(error: unknown): NextResponse {
  if (error instanceof BrandError) return NextResponse.json({ error: error.code, code: error.code, detail: error.detail ?? null }, { status: STATUS[error.code] })
  throw error
}
export const invalid = (issue?: z.ZodIssue) => NextResponse.json({ error: "Invalid brand", code: "INVALID", detail: { field: issue?.path[0] ?? null } }, { status: 400 })
