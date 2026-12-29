import { z } from "zod"
import { MERCH_LIMITS as L, STAND_STATES, VINYL_CONDITIONS } from "@/lib/mtm/merch/model"

const id = z.string().trim().min(1).max(128)
const brand = z.string().trim().min(1).max(60)
const category = z.string().trim().max(60).nullish()
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => { const at = new Date(`${value}T00:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value) })

/** Several products at once, under one brand: that is how they stand in the catalog. */
export const ProductsAdd = z.object({ brand, category, externalIds: z.array(id).max(100).default([]), name: z.string().trim().min(1).max(200).optional() }).strict()
  .refine((input) => (input.externalIds.length > 0) !== (input.name !== undefined))
export const ProductChange = z.object({ name: z.string().trim().min(1).max(200).optional(), brand: brand.optional(), category }).strict()

export const StandsGive = z.object({ customerIds: z.array(id).min(1).max(L.standsAtOnce), name: z.string().trim().min(1).max(80), givenOn: day }).strict()
export const StandChange = z.object({ name: z.string().trim().min(1).max(80).optional(), givenOn: day.optional() }).strict()

const clientPhotoId = z.string().trim().min(8).max(128).nullish().transform((value) => value ?? null)
const head = { visitId: id, madeAt: z.iso.datetime() }
export const ReportBody = z.discriminatedUnion("part", [
  z.object({ ...head, part: z.literal("stock"), items: z.array(z.object({ productId: id, quantity: z.number().int().min(0).max(L.quantity) })).max(L.products) }),
  z.object({ ...head, part: z.literal("stands"), items: z.array(z.object({ standId: id, state: z.enum(STAND_STATES), clientPhotoId })).max(200) }),
  z.object({
    ...head, part: z.literal("vinyl"), quantity: z.number().int().min(0).max(L.vinyls), condition: z.enum(VINYL_CONDITIONS).nullish().transform((value) => value ?? null),
    comment: z.string().trim().max(L.comment).nullish().transform((value) => value || null), clientPhotoId,
  }),
]).refine((input) => input.part !== "vinyl" || input.quantity === 0 || input.condition !== null)
