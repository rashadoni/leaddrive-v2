import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { z, ZodError } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"

type RouteContext = { params: Promise<{ id: string }> }

const updateSchema = z.object({
  accountName: z.string().min(1).max(200).optional(),
  accountNumber: z.string().max(50).optional().nullable(),
  bankName: z.string().min(1).max(200).optional(),
  bankCode: z.string().max(50).optional().nullable(),
  swiftCode: z.string().max(20).optional().nullable(),
  currency: z.string().max(10).optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
}).strict()

// PUT — update bank account
export const PUT = withRlsAuth<RouteContext>("finance", "write", async (req, { orgId }, { params }) => {
  const { id } = await params

  const existing = await prisma.bankAccount.findFirst({ where: { id, organizationId: orgId } })
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })

  let body
  try { body = await req.json() } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  let data
  try { data = updateSchema.parse(body) } catch (e) {
    if (e instanceof ZodError) return NextResponse.json({ error: "Validation failed", details: e.flatten().fieldErrors }, { status: 400 })
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }

  if (data.isDefault) {
    await prisma.bankAccount.updateMany({
      where: { organizationId: orgId, isDefault: true },
      data: { isDefault: false },
    })
  }

  // A closed account is not the one new payments start from.
  const account = await prisma.bankAccount.update({ where: { id }, data: data.isActive === false ? { ...data, isDefault: false } : data })
  return NextResponse.json({ data: account })
})

// DELETE — an account nothing was written on. The database deletes an account's statements with it, so one that has
// them, or payment orders, or documents of the books, is refused: it is closed instead (`isActive: false`), as «Contracts» do.
export const DELETE = withRlsAuth<RouteContext>("finance", "delete", async (_req, { orgId }, { params }) => {
  const { id } = await params

  const existing = await prisma.bankAccount.findFirst({ where: { id, organizationId: orgId } })
  if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const [statements, orders] = await Promise.all([
    prisma.bankStatement.count({ where: { organizationId: orgId, bankAccountId: id } }),
    prisma.paymentOrder.count({ where: { organizationId: orgId, bankAccountId: id } }),
  ])
  const inUse = () => NextResponse.json({ error: "ACCOUNT_IN_USE", code: "ACCOUNT_IN_USE", details: { statements, orders } }, { status: 409 })
  if (statements > 0 || orders > 0) return inUse()
  try {
    await prisma.bankAccount.delete({ where: { id } })
  } catch (e) {
    // A document of the books stands on it: their foreign key says so.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") return inUse()
    throw e
  }
  return NextResponse.json({ success: true })
})
