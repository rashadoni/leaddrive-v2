/**
 * «Создать документы» — /api/v1/contracts/:id/documents/pack (owner 2026-12-04, mock «Проверка, реквизиты, документы»;
 * rules — src/lib/clm/document-pack.ts).
 *
 * GET  — what the pack would start from: the deal's lines or one line for the contract's value, the VAT rate, the
 *        invoice's days to pay, the act's day, what the contract already has, and whether this person may make the
 *        invoice and the act (`finance`: the organization's Finance module and invoices:write).
 * POST { protocol, invoice, act, lines: [{ productId?, name, unit?, quantity, unitPrice }], actDate? }
 *      — the chosen documents as drafts, in one transaction under the contract's row lock. An act needs the invoice.
 *        A contract being written or agreed gets them too (the owner's rule for the pack): nothing goes to the client
 *        until the contract takes effect — sending the invoice and signing the act wait for it.
 *
 * POST { advance: true } — a contract in two parts (its Əlavə №1 in sections, src/lib/clm/contract-parts-server.ts):
 *      the invoice of the share due at signing, a draft — the monthly invoices are the finance job's, the rest of the
 *      one-time part follows its payment order. The usual pack's invoice is refused for it (409 USE_ADVANCE).
 *
 * Refusals: 400 the choice or a line (`packProblem`); 403 FINANCE_MODULE_OFF / INVOICES_WRITE_DENIED for an invoice or
 * an act; 409 CONTRACT_CLOSED (rejected, cancelled, ended), DOCUMENTS_EXIST (a protocol or an invoice is already there —
 * a second press makes nothing; for the advance — its invoice is there), NO_ADVANCE (no share is due at signing).
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { getMobileAuth } from "@/lib/mobile-auth"
import { organizationHasModule } from "@/lib/org-module-check"
import { effectiveHiddenModules } from "@/lib/user-module-access"
import { makeDocumentPack, packDefaults } from "@/lib/clm/document-pack-server"
import { makeAdvanceInvoice } from "@/lib/clm/contract-parts-server"
import { isPurchaseContract } from "@/lib/clm/contract-requests"
import { PACK_MAX_LINES, packChoice, packProblem } from "@/lib/clm/document-pack"

type Params = { params: Promise<{ id: string }> }

/** The invoice and the act are the Finance module's, as «Выставить счёт» is: the organization's, then this person's. */
async function financeFor(auth: { orgId: string; role: string; hiddenModules?: string[] }): Promise<"ok" | "FINANCE_MODULE_OFF" | "INVOICES_WRITE_DENIED"> {
  const moduleOn =
    auth.role === "superadmin" ||
    ((await organizationHasModule(auth.orgId, "finance")) && !effectiveHiddenModules(auth.role, auth.hiddenModules).includes("finance"))
  if (!moduleOn) return "FINANCE_MODULE_OFF"
  return checkPermission(auth.role as Role, "invoices", "write") ? "ok" : "INVOICES_WRITE_DENIED"
}

export const GET = withRlsAuth("contracts", "write", async (_req, auth, { params }: Params) => {
  const { id: contractId } = await params
  try {
    const defaults = await packDefaults(auth.orgId, contractId)
    if (!defaults) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const finance = await financeFor(auth)
    return NextResponse.json({ success: true, data: { ...defaults, finance } })
  } catch (e) {
    console.error("[contracts/:id/documents/pack GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).transform((value) => new Date(`${value}T00:00:00.000Z`)).refine((date) => Number.isFinite(date.getTime()))
const bodySchema = z.object({
  protocol: z.boolean().default(false),
  invoice: z.boolean().default(false),
  act: z.boolean().default(false),
  actDate: day.optional(),
  lines: z
    .array(
      z.object({
        productId: z.string().min(1).max(64).nullish(),
        name: z.string().max(300),
        unit: z.string().max(40).nullish(),
        quantity: z.number(),
        unitPrice: z.number(),
      }),
    )
    .max(PACK_MAX_LINES),
})

export const POST = withRlsAuth("contracts", "write", async (req, auth, { params }: Params) => {
  const { id: contractId } = await params
  const raw = await req.json().catch(() => null)
  // By a contract of buying we pay: its prices came with it, and there is nobody to invoice (src/lib/clm/contract-requests.ts).
  if (await isPurchaseContract(auth.orgId, contractId)) return NextResponse.json({ error: "PURCHASE_CONTRACT", code: "PURCHASE_CONTRACT" }, { status: 409 })
  if (raw && typeof raw === "object" && (raw as { advance?: unknown }).advance === true) {
    // A finance action: never from the field app's token (see create-invoice).
    if (getMobileAuth(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    const finance = await financeFor(auth)
    if (finance !== "ok") return NextResponse.json({ error: finance, code: finance }, { status: 403 })
    try {
      const result = await makeAdvanceInvoice(auth.orgId, { contractId, userId: auth.userId ?? null })
      if (!result.ok) return NextResponse.json({ error: result.code, code: result.code }, { status: result.code === "NOT_FOUND" ? 404 : 409 })
      return NextResponse.json({ success: true, data: { protocol: null, invoice: result.invoice, act: null } }, { status: 201 })
    } catch (e) {
      console.error("[contracts/:id/documents/pack POST advance]", e)
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
  }
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message, code: "BAD_REQUEST" }, { status: 400 })
  const choice = packChoice(parsed.data)
  const problem = packProblem(parsed.data.lines, choice)
  if (problem) return NextResponse.json({ error: problem.code, code: problem.code, line: problem.line ?? null }, { status: 400 })

  if (choice.invoice) {
    // A finance action: never from the field app's token (see create-invoice).
    if (getMobileAuth(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    const finance = await financeFor(auth)
    if (finance !== "ok") return NextResponse.json({ error: finance, code: finance }, { status: 403 })
  }

  try {
    const result = await makeDocumentPack(auth.orgId, {
      contractId,
      userId: auth.userId ?? null,
      choice,
      lines: parsed.data.lines,
      actDate: parsed.data.actDate ?? null,
    })
    if (!result.ok) {
      return NextResponse.json(
        { error: result.code, code: result.code, ...(result.exists ? { exists: result.exists } : {}) },
        { status: result.code === "NOT_FOUND" ? 404 : 409 },
      )
    }
    return NextResponse.json({ success: true, data: result.made }, { status: 201 })
  } catch (e) {
    console.error("[contracts/:id/documents/pack POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
