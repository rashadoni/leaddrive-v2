import { z } from "zod"
import { PLANOGRAM_LIMITS as L } from "@/lib/mtm/planogram/shelf"
import { CHECK_REASONS } from "@/lib/mtm/planogram/checks"

const id = z.string().trim().min(1).max(128)
export const planogramName = z.string().trim().min(1).max(120)
export const planogramSection = z.string().trim().max(60).nullish()

export const ShelvesInput = z.array(z.object({
  heightMm: z.number().int().min(L.minShelfHeightMm).max(L.maxShelfHeightMm).nullish(),
  items: z.array(z.object({ productId: id, facings: z.number().int().min(1).max(L.maxFacings) }).strict()).max(L.maxPlacesPerShelf),
}).strict()).min(1).max(L.maxShelves)

export const DraftInput = z.object({
  revision: z.number().int().min(1),
  name: planogramName.optional(),
  section: planogramSection,
  widthMm: z.number().int().min(L.minWidthMm).max(L.maxWidthMm).optional(),
  depthMm: z.number().int().min(L.minDepthMm).max(L.maxDepthMm).nullish(),
  shelves: ShelvesInput.optional(),
}).strict()

export const ProductInput = z.object({
  name: z.string().trim().min(1).max(160),
  category: z.string().trim().max(60).nullish(),
  barcode: z.string().trim().max(64).nullish(),
  widthMm: z.number().int().min(L.minPackMm).max(L.maxPackMm),
  heightMm: z.number().int().min(L.minPackMm).max(L.maxPackMm),
  depthMm: z.number().int().min(L.minPackMm).max(L.maxPackMm).nullish(),
  brand: z.string().trim().max(60).nullish(),
  isKey: z.boolean().optional(),
  imageId: id.nullish(),
}).strict()

export const ChoiceInput = z.object({
  groups: z.array(z.object({
    objectType: z.enum(["STORE", "PHARMACY", "CLINIC", "OTHER"]),
    category: z.enum(["VIP", "A", "B", "C", "D"]),
  }).strict()).max(40),
  storeIds: z.array(id).max(2000),
}).strict()

export const CheckSaveInput = z.object({
  requestKey: z.string().trim().min(8).max(80),
  planogramId: id,
  customerId: id,
  versionId: id,
  visitId: id,
  newestPhotoId: id,
  photoId: id,
  marks: z.record(z.string(), z.unknown()),
  frame: z.unknown().optional(),
  share: z.object({ rival: z.number().int().min(0).max(2000), extraOwn: z.number().int().min(0).max(2000) }).strict().nullish(),
  action: z.enum(["ACCEPT", "FIX", "SKIP"]),
  reasons: z.array(z.enum(CHECK_REASONS)).max(CHECK_REASONS.length).default([]),
  note: z.string().max(1000).nullish(),
}).strict()

export const WEEK_KEY = /^\d{4}-\d{2}-\d{2}$/
export const isDayKey = (value: string) => WEEK_KEY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))

export async function readInput<T>(req: Request, schema: z.ZodType<T>): Promise<T | null> {
  const parsed = schema.safeParse(await req.json().catch(() => null))
  return parsed.success ? parsed.data : null
}
