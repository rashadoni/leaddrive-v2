import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { DEFAULT_CURRENCY } from "@/lib/constants"
import { LINE_TYPES } from "@/lib/cpq/line-types"
import { isSupportedProductCurrency, MAX_PRODUCT_PRICE } from "@/lib/products/pricing"
import { productOfferShape, resolveOfferWrite } from "@/lib/products/offer-input"
import type { Prisma } from "@prisma/client"
import { withRls } from "@/lib/with-rls"

const productCurrencySchema = z.string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine(isSupportedProductCurrency, { message: "Unsupported currency" })

const createSchema = z.object({
  name: z.string().min(1),
  // Форма продукта шлёт `description: description || null`, то есть при пустом
  // поле — null. `.optional()` принимает string | undefined, но НЕ null,
  // поэтому создать продукт без описания было нельзя вовсе: 400 «Invalid
  // input: expected string, received null», а экран показывал глухое
  // «Не удалось создать». Обновление того же продукта при этом работало —
  // в `updateSchema` поле всегда было nullable. Колонка в базе тоже nullable.
  description: z.string().nullable().optional(),
  category: z.string().default("service"),
  sku: z.string().max(64).nullable().optional(),
  // No default: a product that says how it is paid gets its type from that (offer-input.ts).
  productType: z.enum(LINE_TYPES).optional(),
  price: z.number().finite().nonnegative().max(MAX_PRODUCT_PRICE).default(0),
  currency: productCurrencySchema.default(DEFAULT_CURRENCY),
  isActive: z.boolean().default(true),
  unit: z.string().trim().max(20).nullable().optional(),
  features: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  ...productOfferShape,
})

export const GET = withRls(async (req, { orgId }) => {
  const searchParams = new URL(req.url).searchParams
  const activeOnly = searchParams.get("active") === "1"
  const search = searchParams.get("search") || ""
  const products = await prisma.product.findMany({
    where: {
      organizationId: orgId,
      ...(activeOnly ? { isActive: true } : {}),
      ...(search ? { name: { contains: search, mode: "insensitive" as const } } : {}),
    },
    orderBy: { name: "asc" },
  })

  return NextResponse.json({ success: true, data: products })
})

export const POST = withRls(async (req, { orgId }) => {
  const body = await req.json()
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })

  const offer = resolveOfferWrite(parsed.data, null)
  if (!offer.ok) return NextResponse.json({ error: offer.code }, { status: 400 })
  const { priceTiers, ...rest } = { ...parsed.data, ...offer.data }

  const product = await prisma.product.create({
    data: {
      ...rest,
      productType: rest.productType ?? "other",
      // No steps — the column stays NULL (a JSON `null` is a different value to the CHECK).
      ...(priceTiers ? { priceTiers: priceTiers as unknown as Prisma.InputJsonValue } : {}),
      organizationId: orgId,
    },
  })

  return NextResponse.json({ success: true, data: product }, { status: 201 })
})
