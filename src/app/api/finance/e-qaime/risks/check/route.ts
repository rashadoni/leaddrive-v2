/**
 * POST { voen } — ask the tax registry about one counterparty of the organization's e-qaimə (or its own company). The
 * check is the one beside a contract and is kept in the same row, so both screens show one answer.
 *
 * One VÖEN a request, only somebody the organization has invoices with, only on a person's press: the registry is a
 * public site. A check made today is given back without asking again, unless it had gaps.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { checkRateLimit } from "@/lib/rate-limit"
import { unknownOf, checkRows } from "@/lib/clm/counterparty-check"
import { readTaxChecks, saveTaxCheck } from "@/lib/clm/counterparty-check-store"
import { checkTaxpayer, bakuDay } from "@/lib/companies/az-taxpayer-check"
import { RegistryUnavailableError } from "@/lib/companies/az-taxpayer-registry"
import { isInvoiceParty } from "@/lib/finance/e-qaime-insight-store"

const bodySchema = z.object({ voen: z.string().regex(/^\d{10}$/) }).strict()
const RATE = { maxRequests: 20, windowMs: 60_000 }
const refuse = (status: number, code: string) => NextResponse.json({ error: code, code }, { status })

export const POST = withRlsAuth("finance", "write", async (req, { orgId, userId }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse(400, "INVALID_VOEN")
  const { voen } = parsed.data
  if (!(await isInvoiceParty(orgId, voen))) return refuse(404, "NOT_A_PARTY")
  const kept = (await readTaxChecks(orgId, [voen])).get(voen)
  if (kept && bakuDay(new Date(kept.checkedAt)) === bakuDay(new Date()) && unknownOf(checkRows(kept.facts)) === 0) {
    return NextResponse.json({ data: { check: kept, asked: false } })
  }
  if (!checkRateLimit(`e-qaime-check:${orgId}`, RATE)) return refuse(429, "RATE_LIMITED")
  try {
    const facts = await checkTaxpayer(voen)
    if (!facts) return refuse(404, "NOT_IN_REGISTRY")
    return NextResponse.json({ data: { check: await saveTaxCheck(orgId, userId ?? null, facts), asked: true } })
  } catch (error) {
    if (!(error instanceof RegistryUnavailableError)) throw error
    console.warn("[finance/e-qaime/risks] registry unavailable", error.message)
    return refuse(502, "REGISTRY_UNAVAILABLE")
  }
})
